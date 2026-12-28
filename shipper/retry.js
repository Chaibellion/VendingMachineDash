'use strict';

// Tries an upload again when its connection broke (the dashboard restarting, or hanging up).
// Only for uploads that are safe to send twice: the dashboard may have stored one whose answer
// got lost. Progress rows are (it ignores rows it has). Log lines simply go again on the next run,
// where the dashboard skips the ones it already stored (server/ingest/resentLines.js).

const WAITS_MS = [2000, 5000]; // before the 2nd and the 3rd try

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// fetch() reports every broken connection as a TypeError with the reason in `cause`. An answer
// with an error status, or no answer within post()'s time limit, is something else.
const isConnectionError = (err) => err instanceof TypeError && Boolean(err.cause);

// "fetch failed (ECONNRESET)": the reason, which the message alone leaves out.
function errorText(err) {
  const reason = err.cause && (err.cause.code || err.cause.message);
  return reason ? `${err.message} (${reason})` : err.message;
}

async function withRetry(send, onRetry = () => {}, waits = WAITS_MS) {
  for (let i = 0; ; i++) {
    try {
      return await send();
    } catch (err) {
      if (!isConnectionError(err) || i >= waits.length) throw err;
      onRetry(err, waits[i]);
      await sleep(waits[i]);
    }
  }
}

module.exports = { withRetry, errorText };
