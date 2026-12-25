import { beforeAll,afterAll,beforeEach,describe,it,expect } from 'vitest';
import { initializeTestEnvironment,assertFails,assertSucceeds,type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { readFileSync } from 'node:fs';
import { ref,set,get,runTransaction } from 'firebase/database';
import { defaults,initialState,transition,type Game } from '../src/game';
let env:RulesTestEnvironment;
const projectId='demo-buzzer';
const id='room-test';
const path='games/'+id;
const db=(uid:string)=>env.authenticatedContext(uid).database();
const game=():Game=>({owner:'host',code:'123456',createdAt:Date.now(),expiresAt:Date.now()+3600000,settings:{...defaults},state:initialState()});
async function seed(eliminateOnIncorrect=true){
 const g=game();g.settings.eliminateOnIncorrect=eliminateOnIncorrect;await assertSucceeds(set(ref(db('host'),path),g));
 await assertSucceeds(set(ref(db('host'),path+'/teams/red'),{name:'Red'}));
 await assertSucceeds(set(ref(db('host'),path+'/teams/blue'),{name:'Blue'}));
 await assertSucceeds(set(ref(db('a'),path+'/players/a'),{name:'Alice',teamId:'red',joinedAt:Date.now()}));
 await assertSucceeds(set(ref(db('b'),path+'/players/b'),{name:'Bob',teamId:'blue',joinedAt:Date.now()}));
 const current=(await get(ref(db('host'),path))).val() as Game;
 current.state=transition(current.state,'start',current);await assertSucceeds(set(ref(db('host'),path+'/state'),current.state));return current;
}
beforeAll(async()=>{env=await initializeTestEnvironment({projectId,database:{host:'127.0.0.1',port:9000,rules:readFileSync('database.rules.json','utf8')}});});
beforeEach(async()=>{await env.clearDatabase();});
afterAll(async()=>{await env?.cleanup();});
describe('Realtime Database security',()=>{
 it('can create a room and reserve code but cannot list codes or rooms',async()=>{const g=game();await assertSucceeds(set(ref(db('host'),path),g));await assertSucceeds(set(ref(db('host'),'codes/123456'),{gameId:id,owner:'host',expiresAt:g.expiresAt}));await assertSucceeds(get(ref(db('viewer'),'codes/123456')));await assertFails(get(ref(db('viewer'),'codes')));await assertFails(get(ref(db('viewer'),'games')));});
 it('rejects unauthenticated reads and outsider game writes',async()=>{await seed();await assertFails(get(ref(env.unauthenticatedContext().database(),path)));await assertSucceeds(get(ref(db('viewer'),path)));await assertFails(set(ref(db('viewer'),path+'/state/phase'),'ended'));await assertFails(set(ref(db('a'),path+'/settings/correctPoints'),100));});
 it('permits exactly one competing buzz and blocks overwrites',async()=>{const g=await seed();const generation=g.state.generation;const attempt=(uid:string,competitorId:string)=>runTransaction(ref(db(uid),path+'/state/buzz'),v=>v==null?{playerId:uid,competitorId,generation}:undefined,{applyLocally:false});const results=await Promise.allSettled([attempt('a','red'),attempt('b','blue')]);expect(results.filter(r=>r.status==='fulfilled'&&r.value.committed)).toHaveLength(1);await assertFails(set(ref(db('b'),path+'/state/buzz'),{playerId:'b',competitorId:'blue',generation}));});
 it('rejects spoofed, stale, spectator and out-of-window buzzes',async()=>{const g=await seed(),generation=g.state.generation;const r=path+'/state/buzz';await assertFails(set(ref(db('a'),r),{playerId:'b',competitorId:'blue',generation}));await assertFails(set(ref(db('a'),r),{playerId:'a',competitorId:'blue',generation}));await assertFails(set(ref(db('a'),r),{playerId:'a',competitorId:'red',generation:generation-1}));await assertFails(set(ref(db('viewer'),r),{playerId:'viewer',competitorId:'red',generation}));await assertSucceeds(set(ref(db('host'),path+'/state'),{...g.state,phase:'paused'}));await assertFails(set(ref(db('a'),r),{playerId:'a',competitorId:'red',generation}));});
 it('blocks joining after start by default, but permits self-join in lobby',async()=>{await seed();await assertFails(set(ref(db('late'),path+'/players/late'),{name:'Late',teamId:'red',joinedAt:Date.now()}));await assertFails(set(ref(db('a'),path+'/players/a/name'),'New name'));});
 it('enforces team exclusion and host judgement',async()=>{const g=await seed();await assertSucceeds(set(ref(db('a'),path+'/state/buzz'),{playerId:'a',competitorId:'red',generation:g.state.generation}));const current=(await get(ref(db('host'),path))).val() as Game;const next=transition(current.state,'incorrect',current);await assertSucceeds(set(ref(db('host'),path+'/state'),next));await assertFails(set(ref(db('a'),path+'/state/buzz'),{playerId:'a',competitorId:'red',generation:next.generation}));});
 it('allows only the lobby host to change the boolean elimination setting',async()=>{const g=game();await assertSucceeds(set(ref(db('host'),path),g));const setting=path+'/settings/eliminateOnIncorrect';await assertSucceeds(set(ref(db('host'),setting),false));await assertFails(set(ref(db('viewer'),setting),true));await assertFails(set(ref(db('host'),setting),'false'));expect((await get(ref(db('host'),setting))).val()).toBe(false);});
 it('permits a fresh buzz from the same team when elimination is disabled',async()=>{const g=await seed(false);const r=path+'/state/buzz';await assertFails(set(ref(db('host'),path+'/settings/eliminateOnIncorrect'),true));await assertSucceeds(set(ref(db('a'),r),{playerId:'a',competitorId:'red',generation:g.state.generation}));const current=(await get(ref(db('host'),path))).val() as Game;const next=transition(current.state,'incorrect',current);await assertSucceeds(set(ref(db('host'),path+'/state'),next));await assertFails(set(ref(db('a'),r),{playerId:'a',competitorId:'red',generation:g.state.generation}));await assertSucceeds(set(ref(db('a'),r),{playerId:'a',competitorId:'red',generation:next.generation}));});
 it('rejects pre-populated player records at game creation',async()=>{const g=game();await assertFails(set(ref(db('host'),path),{...g,players:{a:{name:'Fake',teamId:'red',joinedAt:Date.now()}}}));});
});
