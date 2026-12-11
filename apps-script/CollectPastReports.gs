/**
 * Phase 0, run once: copy every past report attachment from Gmail into one Drive folder.
 *
 * Run it in the Google account that receives the park's daily report emails
 * (open an incognito window with only that account signed in, go to script.google.com, New project).
 *
 *   1. Paste this file in, set CONFIG below, save.
 *   2. Run `preview`: the log lists the email subjects the search finds and how many of each.
 *      Check every report type is there and nothing unrelated is. Adjust gmailQuery if needed.
 *   3. Run `collect`. Google stops a script after 6 minutes, so it saves its place; if the log says
 *      "Not finished", run `collect` again until it says "Done".
 *   4. In Drive, right-click the folder > Download. Upload the zip to the Claude session.
 *
 * Files keep the name the reservation system gave them. A name without a report date gets the
 * email's date added (e.g. _2025-06-01T0612), the same rule the daily update script uses, so the
 * two scripts never copy the same report twice. Nothing is deleted or changed in Gmail.
 */
const CONFIG = {
  folderName: 'Snowy Peaks raw exports',
  // Every report email ever received. Add the park's name and each report's subject words.
  gmailQuery: 'has:attachment (filename:csv OR filename:xlsx) ' +
              '(subject:"Snowy Peaks" OR subject:"Occupancy by Site Type" OR subject:Cancel OR subject:Origination)',
};

const STAMP_ = /\d{4}-\d{2}-\d{2}T\d{4}/;
const BATCH_ = 100;                 // threads per Gmail search page

function preview() {
  const subjects = {};
  let start = 0, threads;
  do {
    threads = GmailApp.search(CONFIG.gmailQuery, start, BATCH_);
    threads.forEach(t => t.getMessages().forEach(m => {
      const s = m.getSubject().replace(/\d{1,4}[-\/]\d{1,2}[-\/]\d{1,4}/g, '<date>');
      const files = m.getAttachments().filter(a => /\.(csv|xlsx)$/i.test(a.getName())).length;
      if (!files) return;
      subjects[s] = subjects[s] || { emails: 0, first: m.getDate(), last: m.getDate() };
      const e = subjects[s];
      e.emails++;
      if (m.getDate() < e.first) e.first = m.getDate();
      if (m.getDate() > e.last) e.last = m.getDate();
    }));
    start += threads.length;
  } while (threads.length === BATCH_);
  const fmt = d => Utilities.formatDate(d, 'UTC', 'yyyy-MM-dd');
  Object.keys(subjects).sort().forEach(s => {
    const e = subjects[s];
    Logger.log('%s emails  %s to %s  "%s"', e.emails, fmt(e.first), fmt(e.last), s);
  });
  Logger.log('%s different subjects. If a report is missing, add its subject words to gmailQuery.', Object.keys(subjects).length);
}

function collect() {
  const props = PropertiesService.getScriptProperties();
  const started = Date.now();
  const folder = getFolder_();
  const have = new Set();
  const it = folder.getFiles();
  while (it.hasNext()) have.add(it.next().getName());

  let start = Number(props.getProperty('collect_start') || 0), threads, copied = 0;
  do {
    threads = GmailApp.search(CONFIG.gmailQuery, start, BATCH_);
    threads.forEach(t => t.getMessages().forEach(m => m.getAttachments().forEach(a => {
      let n = a.getName();
      if (!/\.(csv|xlsx)$/i.test(n)) return;
      if (!STAMP_.test(n)) n = n.replace(/(\.\w+)$/, '_' + Utilities.formatDate(m.getDate(), 'UTC', "yyyy-MM-dd'T'HHmm") + '$1');
      if (have.has(n)) return;
      folder.createFile(a.copyBlob().setName(n));
      have.add(n); copied++;
    })));
    start += threads.length;
    props.setProperty('collect_start', String(start));
    if (Date.now() - started > 4.5 * 60 * 1000 && threads.length === BATCH_) {
      Logger.log('Not finished: copied %s file(s) this run, %s in the folder. Run collect again.', copied, have.size);
      return;
    }
  } while (threads.length === BATCH_);
  props.deleteProperty('collect_start');
  Logger.log('Done: copied %s file(s) this run; the folder "%s" holds %s files.', copied, CONFIG.folderName, have.size);
}

/** Start over from the newest email (files already copied are kept and not copied again). */
function resetCollect() {
  PropertiesService.getScriptProperties().deleteProperty('collect_start');
}

function getFolder_() {
  const f = DriveApp.getFoldersByName(CONFIG.folderName);
  return f.hasNext() ? f.next() : DriveApp.createFolder(CONFIG.folderName);
}
