/**
 * Snowy Peaks Pacing: daily update.
 * Runs each morning in the Google account that receives the Campspot report emails:
 *   1. copies new report attachments from Gmail into the "Snowy Peaks raw exports" Drive folder
 *      (the same folder the one-off collection script filled);
 *   2. sends every recent file in that folder it hasn't sent before to the Snowy Peaks Pacing site,
 *      which strips guest details and updates the dashboard data;
 *   3. emails you only if something went wrong or no new occupancy report was added.
 *
 * Setup (once): paste this file into a new Apps Script project, check siteUrl below, run `setup`,
 * follow the log. Then run `dailyUpdate` once by hand to see it work.
 * Updating this script later: replace all the text and save. The token and the daily run are kept.
 */
const CONFIG = {
  folderName: 'Snowy Peaks raw exports',
  siteUrl: 'https://snowy-peaks-pacing.netlify.app',   // your site's address, exactly as Netlify shows it
  gmailQuery: 'has:attachment (filename:csv OR filename:xlsx) ' +
              '(subject:"Snowy Peaks" OR subject:"Occupancy by Site Type" OR subject:Cancel OR subject:Origination) newer_than:3d',
  lookbackDays: 7,              // files whose report date is within the last week are considered
  runHour: 7,                   // 7am Mountain, about an hour after Campspot's reports land (6:10-6:25)
  runTimezone: 'America/Denver',
};

const STAMP_ = /\d{4}-\d{2}-\d{2}T\d{4}/;

function setup() {
  const props = PropertiesService.getScriptProperties();
  let token = props.getProperty('INGEST_TOKEN');
  if (!token) {
    token = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '').slice(0, 12);
    props.setProperty('INGEST_TOKEN', token);
  }
  ScriptApp.getProjectTriggers()
    .filter(t => t.getHandlerFunction() === 'dailyUpdate')
    .forEach(t => ScriptApp.deleteTrigger(t));
  // nearMinute(0): Google runs it within about 15 minutes of the hour
  ScriptApp.newTrigger('dailyUpdate').timeBased().everyDays(1).atHour(CONFIG.runHour).nearMinute(0)
    .inTimezone(CONFIG.runTimezone).create();
  getFolder_();
  Logger.log('Daily run set for about %s:00 %s.', CONFIG.runHour, CONFIG.runTimezone);
  const res = UrlFetchApp.fetch(CONFIG.siteUrl + '/api/status', { muteHttpExceptions: true });
  if (res.getResponseCode() >= 500 && !/passcode/i.test(res.getContentText())) {
    Logger.log('WARNING: %s did not answer (%s). Check siteUrl at the top of this script.', CONFIG.siteUrl, res.getResponseCode());
  } else {
    Logger.log('The site answered at %s.', CONFIG.siteUrl);
  }
  Logger.log('Now add this as INGEST_TOKEN in Netlify (Project configuration > Environment variables), then redeploy:');
  Logger.log(token);
}

function dailyUpdate() {
  const folder = getFolder_();
  const copied = copyNewAttachments_(folder);
  const report = sendNewFiles_(folder);
  Logger.log('Copied %s attachment(s) from Gmail; sent %s file(s).', copied, report.sent.length);
  report.sent.forEach(r => Logger.log('%s -> %s', r.name, r.result));

  const problems = report.failed.map(r => `${r.name}: ${r.result}`);
  const gotReport = report.sent.some(r => /added 20/.test(r.result));
  if (!gotReport) problems.push('No new occupancy report was added today. Check that Campspot sent the daily reports.');
  if (problems.length) {
    MailApp.sendEmail(Session.getEffectiveUser().getEmail(), 'Snowy Peaks Pacing: daily update needs a look',
      problems.join('\n') + `\n\nCheck page: ${CONFIG.siteUrl}/status.html`);
  }
  forgetOldSends_();
}

function getFolder_() {
  const it = DriveApp.getFoldersByName(CONFIG.folderName);
  return it.hasNext() ? it.next() : DriveApp.createFolder(CONFIG.folderName);
}

// Same naming rule as the collection script: a name without a report date gets the email's date (UTC).
function stampedName_(name, date) {
  return STAMP_.test(name) ? name : name.replace(/(\.\w+)$/, '_' + Utilities.formatDate(date, 'UTC', "yyyy-MM-dd'T'HHmm") + '$1');
}

function copyNewAttachments_(folder) {
  const have = new Set();
  const files = folder.getFiles();
  while (files.hasNext()) have.add(files.next().getName());
  let copied = 0;
  GmailApp.search(CONFIG.gmailQuery, 0, 50).forEach(t => t.getMessages().forEach(m => m.getAttachments().forEach(a => {
    if (!/\.(csv|xlsx)$/i.test(a.getName())) return;
    const n = stampedName_(a.getName(), m.getDate());
    if (have.has(n)) return;
    folder.createFile(a.copyBlob().setName(n));
    have.add(n); copied++;
  })));
  return copied;
}

function sendNewFiles_(folder) {
  const props = PropertiesService.getScriptProperties();
  const token = props.getProperty('INGEST_TOKEN');
  if (!token) throw new Error('Run setup() first.');
  // Judge recency by the report date in the file name (when Campspot produced it), not by when the
  // file landed in Drive: the folder holds every past report, and a bulk copy must not resend history.
  const since = Utilities.formatDate(new Date(Date.now() - CONFIG.lookbackDays * 864e5), 'UTC', 'yyyy-MM-dd');
  const sentAlready = props.getProperties();
  const todo = [];
  const files = folder.getFiles();
  while (files.hasNext()) {
    const f = files.next();
    const name = stampedName_(f.getName(), f.getDateCreated());
    const stamp = name.match(STAMP_)[0];
    if (stamp.slice(0, 10) < since || sentAlready['sent_' + f.getId()]) continue;
    todo.push({ f, name, stamp });
  }
  todo.sort((a, b) => a.stamp.localeCompare(b.stamp) || a.name.localeCompare(b.name));   // oldest report first

  const sent = [], failed = [];
  todo.forEach(({ f, name }) => {
    const res = UrlFetchApp.fetch(CONFIG.siteUrl + '/api/ingest', {
      method: 'post', contentType: 'application/octet-stream', payload: f.getBlob().getBytes(),
      headers: { 'x-ingest-token': token, 'x-filename': name }, muteHttpExceptions: true,
    });
    const code = res.getResponseCode();
    let body = {};
    try { body = JSON.parse(res.getContentText()); } catch (e) { body = { error: res.getContentText().slice(0, 200) }; }
    const result = body.error ? `error ${code}: ${body.error}`
      : body.seasons && Object.keys(body.seasons).length ? Object.entries(body.seasons).map(([y, s]) => `${y} ${s}`).join('; ')
      : body.added != null ? `${body.added} new cancellation(s)` : (body.reason || body.note || body.status || String(code));
    if (code === 200) {
      props.setProperty('sent_' + f.getId(), new Date().toISOString());
      sent.push({ name, result });
      if (body.status === 'rejected' || (body.unknown_site_types || []).length) {
        failed.push({ name, result: `${result} ${(body.unknown_site_types || []).length ? 'Unrecognised site types: ' + body.unknown_site_types.join(', ') : ''}` });
      }
    } else if (code === 401 || code === 503) {
      throw new Error('The site refused the update (' + result + '). Check INGEST_TOKEN in Netlify matches this script, and that the site was redeployed after adding it.');
    } else {
      failed.push({ name, result });   // tried again tomorrow
    }
  });
  return { sent, failed };
}

// Run by hand if the site was fixed after files were sent: forgets which recent files were sent, then sends
// the last week's files again, oldest first. Safe to repeat: the site skips what it already has.
function resendLastWeek() {
  const props = PropertiesService.getScriptProperties();
  Object.keys(props.getProperties()).filter(k => k.startsWith('sent_')).forEach(k => props.deleteProperty(k));
  dailyUpdate();
}

// Script properties hold at most 500 KB: forget sends older than the lookback window plus a margin.
function forgetOldSends_() {
  const props = PropertiesService.getScriptProperties();
  const cutoff = new Date(Date.now() - (CONFIG.lookbackDays + 30) * 864e5).toISOString();
  Object.entries(props.getProperties()).forEach(([k, v]) => {
    if (k.startsWith('sent_') && v < cutoff) props.deleteProperty(k);
  });
}
