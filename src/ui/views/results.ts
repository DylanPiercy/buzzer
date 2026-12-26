import { type Stats, type Game, statistics, canUndo } from '../../game';
import { html, esc, btn } from '../html';
import { timingStatistics, type QuestionTiming, formatQuestionTime } from '../../question-clock';
import { displayConnections } from '../components/roster';
import { type AppContext } from '../../app/context';

/** Leaderboard and final results, including question timing statistics. */
export function scoreTable(rows: Stats[], title = 'Leaderboard', full = false) {
  return html`<section class="panel leaderboard">
    <h2>${title}</h2>
    <div class="table-scroll">
      <table>
        <thead>
          <tr>
            <th>Competitor</th>
            <th>Points</th>
            ${full ? '<th>Buzzes</th><th>Correct</th><th>Wrong</th><th>Accuracy</th>' : ''}
          </tr>
        </thead>
        <tbody>
          ${
            rows
              .map(
                (r, i) =>
                  html`<tr data-score-id="${esc(r.id)}">
                    <td><span class="rank">${i + 1}</span> ${esc(r.name)}</td>
                    <td class="score">${r.points}</td>
                    ${
                      full
                        ? html`<td>${r.buzzes}</td>
                            <td>${r.correct}</td>
                            <td>${r.incorrect}</td>
                            <td>${r.accuracy}%</td>`
                        : ''
                    }
                  </tr>`,
              )
              .join('') || '<tr><td colspan="6" class="muted">No competitors yet</td></tr>'
          }
        </tbody>
      </table>
    </div>
  </section>`;
}

export function questionTimingResults(g: Game) {
  const stats = timingStatistics(g.state);
  if (!stats.questions.length) return '';
  const who = (q: QuestionTiming | undefined) =>
    q ? `Question ${q.question}${q.competitorName ? ' · ' + q.competitorName : ''}` : 'No timed correct answers';
  const labels = { correct: 'Correct', unanswered: 'Unanswered', skipped: 'Skipped', 'timed-out': 'Timed out' };
  return html`<section class="question-timing-results">
    <h2>Question timings</h2>
    <div class="metric-grid">
      <section class="panel metric">
        <span>Fastest correct answer</span><strong>${formatQuestionTime(stats.fastest?.elapsedMs)}</strong>
        <p>${esc(who(stats.fastest))}</p>
      </section>
      <section class="panel metric">
        <span>Slowest correct answer</span><strong>${formatQuestionTime(stats.slowest?.elapsedMs)}</strong>
        <p>${esc(who(stats.slowest))}</p>
      </section>
      <section class="panel metric">
        <span>Average correct answer time</span><strong>${formatQuestionTime(stats.averageCorrectMs)}</strong>
        <p>Correctly answered questions</p>
      </section>
    </div>
    <section class="panel">
      <div class="section-heading">
        <h2>Time by question</h2>
        <span class="muted">Average: ${formatQuestionTime(stats.averageQuestionMs)}</span>
      </div>
      <p class="muted timing-hint">Only time with buzzers open is counted.</p>
      <div class="table-scroll">
        <table>
          <thead>
            <tr>
              <th>Question</th>
              <th>Result</th>
              <th>Answered by</th>
              <th>Time</th>
            </tr>
          </thead>
          <tbody>
            ${stats.questions
              .map(
                (q) =>
                  html`<tr>
                    <td>${q.question}</td>
                    <td>${labels[q.outcome]}</td>
                    <td>${esc(q.competitorName ?? '—')}</td>
                    <td class="question-time-cell">${formatQuestionTime(q.elapsedMs)}</td>
                  </tr>`,
              )
              .join('')}
          </tbody>
        </table>
      </div>
    </section>
  </section>`;
}

export function results(context: AppContext, g: Game, host: boolean) {
  const appState = context.state;
  const rows = statistics(g),
    winners = rows.filter((r) => r.points === rows[0]?.points);
  const ended = g.state.phase === 'ended';
  const metrics = [
    ['Most buzzes', 'buzzes'],
    ['Most correct', 'correct'],
    ['Most incorrect', 'incorrect'],
  ] as const;
  return html`<section class="results-hero">
      <span class="eyebrow">${ended ? 'FINAL RESULTS' : 'GAME STATISTICS'} · ${g.state.completed} QUESTIONS</span>
      <h1>${esc(ended ? winners.map((r) => r.name).join(' & ') || 'No winner' : 'Game ' + g.code)}</h1>
      <p>
        ${ended ? (winners.length > 1 ? 'Joint winners' : winners.length ? 'Winner' : 'No competitors') + ' · ' + (rows[0]?.points ?? 0) + (rows[0]?.points === 1 ? ' point' : ' points') : g.state.phase === 'lobby' ? 'Game not started' : 'Game has not ended · statistics so far'}
      </p>
    </section>
    <div class="metric-grid">
      ${metrics
        .map(([label, key]) => {
          const highest = Math.max(0, ...rows.map((r) => r[key]));
          return html`<section class="panel metric">
            <span>${label}</span><strong>${highest}</strong>
            <p>
              ${esc(
                highest
                  ? rows
                      .filter((r) => r[key] === highest)
                      .map((r) => r.name)
                      .join(', ')
                  : '—',
              )}
            </p>
          </section>`;
        })
        .join('')}
    </div>
    ${scoreTable(rows, ended ? 'Final leaderboard' : 'Leaderboard', true)}${g.settings.mode === 'teams' ? scoreTable(statistics(g, true), 'Individual contributions', true) : ''}${questionTimingResults(g)}
    <div class="toolbar">
      ${host ? btn('Undo end game', 'undo', '', appState.busy || !appState.connected || !canUndo(g.state)) : ''}${appState.role === 'display' ? '' : '<a class="button primary" href="/" data-nav="/">Back to home</a>'}
    </div>
    ${host ? displayConnections(context, g) : ''}`;
}
