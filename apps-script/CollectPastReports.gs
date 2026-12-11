/**
 * Phase 0, run once: copy every past report attachment from Gmail into one Drive folder.
 *
 * Run it in the Google account that receives the park's daily report emails
 * (open an incognito window with only that account signed in, go to script.google.com, New project).
 *
 *   1. Paste this file in, check CONFIG below, save.
 *   2. Run `preview`. Google stops a script after 6 minutes, so it works a week of email at a time and
 *      saves its place: if the log says "Not finished", run it again. When it is done, the log lists the
 *      email subjects it found and how many of each. Check every report type is there and nothing unrelated
 *      is; adjust gmailQuery if needed (then run `resetAll` and `preview` again).
 *   3. Run `collectAutomatically` once: it runs `collect` every 5 minutes by itself until every file is
 *      copied, then switches itself off and emails you. You can close the browser meanwhile.
 *      (Or run `collect` by hand, again and again, until the log says "Done".)
 *      To stop it early, run `stopAutomatic`.
 *   4. In Drive, right-click the folder > Download. Upload the zip to the Claude session.
 *
 * Files keep the name the reservation system gave them. A name without a report date gets the
 * email's date added (e.g. _2025-06-01T0612), the same rule the daily update script uses, so the
 * two scripts never copy the same report twice. Nothing is deleted or changed in Gmail.
 */
const CONFIG = {
  folderName: 'Snowy Peaks raw exports',
  // Every report email ever received. Add each report's subject words if preview misses any.
  gmailQuery: 'has:attachment (filename:csv OR filename:xlsx) ' +
              '(subject:"Snowy Peaks" OR subject:"Occupancy by Site Type" OR subject:Cancel OR subject:Origination)',
  from: '2023-01-01',     // earliest email to look at; empty weeks are quick
};

const AUTO_EVERY_MIN_ = 5;      // minutes between automatic runs (Google allows 1, 5, 10, 15 or 30)
const AUTO_MAX_RUNS_ = 60;      // safety stop: about 5 hours of runs

const STAMP_ = /\d{4}-\d{2}-\d{2}T\d{4}/;
const WEEK_ = 7 * 864e5;
const LIMIT_MS_ = 4.5 * 60 * 1000;

/**
 * Walks the mailbox a week at a time, oldest first, by email date (not by position in a search, which
 * shifts when a new report arrives and moves its conversation to the top). For each week, calls
 * fn(message) for every matching email sent that week. Saves its place in `key`; returns true when done.
 */
function walkWeeks_(key, fn, started) {
  const props = PropertiesService.getScriptProperties();
  started = started || Date.now();   // when this run began, so time spent before the walk counts too
  let weekStart = new Date(props.getProperty(key) || CONFIG.from + 'T00:00:00Z');
  const done = props.getProperty(key + '_msgs') ? JSON.parse(props.getProperty(key + '_msgs')) : {};
  const fmt = d => Utilities.formatDate(d, 'UTC', 'yyyy/MM/dd');
  while (weekStart.getTime() < Date.now() + 864e5) {
    const weekEnd = new Date(weekStart.getTime() + WEEK_);
    // two days' margin each side: Gmail reads after:/before: in its own time zone; exact dates are checked below
    const q = `${CONFIG.gmailQuery} after:${fmt(new Date(weekStart - 2 * 864e5))} before:${fmt(new Date(weekEnd.getTime() + 2 * 864e5))}`;
    let start = 0, threads;
    do {
      threads = GmailApp.search(q, start, 100);
      for (const t of threads) {
        for (const m of t.getMessages()) {
          const d = m.getDate();
          if (d < weekStart || d >= weekEnd || done[m.getId()]) continue;
          fn(m);
          done[m.getId()] = 1;
          if (Date.now() - started > LIMIT_MS_) {        // out of time: resume inside this week next run
            props.setProperty(key, weekStart.toISOString());
            props.setProperty(key + '_msgs', JSON.stringify(done));
            return false;
          }
        }
      }
      start += threads.length;
    } while (threads.length === 100);
    weekStart = weekEnd;
    props.setProperty(key, weekStart.toISOString());
    props.deleteProperty(key + '_msgs');
    for (const k in done) delete done[k];
  }
  props.deleteProperty(key);
  return true;
}

function preview() {
  const props = PropertiesService.getScriptProperties();
  const subjects = JSON.parse(props.getProperty('preview_subjects') || '{}');
  const day = d => Utilities.formatDate(d, 'UTC', 'yyyy-MM-dd');
  const finished = walkWeeks_('preview_week', m => {
    const s = m.getSubject().replace(/\d{1,4}[-\/.]\d{1,2}[-\/.]\d{1,4}/g, '<date>').slice(0, 120);
    const e = subjects[s] = subjects[s] || { emails: 0, first: day(m.getDate()), last: day(m.getDate()) };
    e.emails++;
    const d = day(m.getDate());          // emails in a week arrive newest first: keep the true first and last
    if (d < e.first) e.first = d;
    if (d > e.last) e.last = d;
  });
  props.setProperty('preview_subjects', JSON.stringify(subjects));
  const reached = props.getProperty('preview_week');
  if (!finished) {
    Logger.log('Not finished: looked through email up to %s. Run preview again.', reached ? reached.slice(0, 10) : 'today');
    return;
  }
  Object.keys(subjects).sort().forEach(s => {
    const e = subjects[s];
    Logger.log('%s emails  %s to %s  "%s"', e.emails, e.first, e.last, s);
  });
  Logger.log('Done: %s different subjects. If a report is missing, add its subject words to gmailQuery.', Object.keys(subjects).length);
  props.deleteProperty('preview_subjects');
}

function collect() {
  const started = Date.now();      // listing a full folder takes a while: it counts against the 6 minutes
  const folder = getFolder_();
  const have = new Set();
  const it = folder.getFiles();
  while (it.hasNext()) have.add(it.next().getName());
  let copied = 0;
  const finished = walkWeeks_('collect_week', m => {
    m.getAttachments().forEach(a => {
      let n = a.getName();
      if (!/\.(csv|xlsx)$/i.test(n)) return;
      if (!STAMP_.test(n)) n = n.replace(/(\.\w+)$/, '_' + Utilities.formatDate(m.getDate(), 'UTC', "yyyy-MM-dd'T'HHmm") + '$1');
      if (have.has(n)) return;
      folder.createFile(a.copyBlob().setName(n));
      have.add(n); copied++;
    });
  }, started);
  const reached = PropertiesService.getScriptProperties().getProperty('collect_week');
  if (!finished) {
    Logger.log('Not finished: copied %s file(s) this run, up to email from %s; %s in the folder. Run collect again.',
      copied, reached ? reached.slice(0, 10) : 'today', have.size);
    return { finished: false, copied: copied, total: have.size, reached: reached ? reached.slice(0, 10) : '' };
  }
  Logger.log('Done: copied %s file(s) this run; the folder "%s" holds %s files.', copied, CONFIG.folderName, have.size);
  return { finished: true, copied: copied, total: have.size };
}

/** Run once: starts a timer that runs `collect` every few minutes until it is done, then emails you. */
function collectAutomatically() {
  stopAutomatic();
  PropertiesService.getScriptProperties().setProperty('auto_runs', '0');
  ScriptApp.newTrigger('autoCollectStep').timeBased().everyMinutes(AUTO_EVERY_MIN_).create();
  Logger.log('Started: collect will run every %s minutes until every file is copied, then stop and email %s. ' +
             'You can close this window. To stop early, run stopAutomatic.', AUTO_EVERY_MIN_, Session.getEffectiveUser().getEmail());
  autoCollectStep();               // first run now
}

/** Called by the timer; not meant to be run by hand. */
function autoCollectStep() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return;            // the previous run is still going
  const props = PropertiesService.getScriptProperties();
  const me = Session.getEffectiveUser().getEmail();
  try {
    const runs = Number(props.getProperty('auto_runs') || 0) + 1;
    props.setProperty('auto_runs', String(runs));
    const r = collect();
    if (r.finished) {
      stopAutomatic();
      props.deleteProperty('auto_runs');
      MailApp.sendEmail(me, 'Snowy Peaks: all report files copied',
        `Every report attachment is now in the Drive folder "${CONFIG.folderName}" (${r.total} files, ${runs} runs).\n\n` +
        'Next: in Google Drive, right-click the folder > Download, and upload the zip to the Claude session.');
    } else if (runs >= AUTO_MAX_RUNS_) {
      stopAutomatic();
      MailApp.sendEmail(me, 'Snowy Peaks: copying stopped before finishing',
        `The automatic copy stopped after ${runs} runs as a safety limit. ${r.total} files are in "${CONFIG.folderName}", ` +
        `up to email from ${r.reached}. Run collectAutomatically again to carry on, or tell Claude.`);
    }
  } catch (e) {
    stopAutomatic();
    MailApp.sendEmail(me, 'Snowy Peaks: copying stopped with an error',
      `The automatic copy stopped: ${e.message}\n\nFiles already copied are kept. Run collectAutomatically again to carry on, or send this email to Claude.`);
    throw e;
  } finally {
    lock.releaseLock();
  }
}

/** Switches the automatic runs off. Files already copied are kept; collect carries on from where it stopped. */
function stopAutomatic() {
  ScriptApp.getProjectTriggers()
    .filter(t => t.getHandlerFunction() === 'autoCollectStep')
    .forEach(t => ScriptApp.deleteTrigger(t));
}

/** Start both over from CONFIG.from (files already copied are kept and not copied again). */
function resetAll() {
  const props = PropertiesService.getScriptProperties();
  ['preview_week', 'preview_week_msgs', 'preview_subjects', 'collect_week', 'collect_week_msgs', 'auto_runs']
    .forEach(k => props.deleteProperty(k));
}

function getFolder_() {
  const f = DriveApp.getFoldersByName(CONFIG.folderName);
  return f.hasNext() ? f.next() : DriveApp.createFolder(CONFIG.folderName);
}
