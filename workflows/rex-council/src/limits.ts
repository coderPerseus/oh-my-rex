export const historyLimits = { rounds: 6, characters: 24000 }
export const attachmentLimits = {
  files: 40,
  characters: 80000,
  perFile: 24000,
  scanned: 4000,
  candidates: 300,
  images: 8,
  imageMiB: 5,
  documentMiB: 10,
  textMiB: 2,
  pathLength: 2048,
  rows: 200,
  columns: 50,
  pages: 30,
  spreadsheetBytes: 32000000,
  officeBytes: 16000000,
  entries: 10000,
  pdfTimeoutMs: 10000,
  pdfBytes: 4000000,
  gitTimeoutMs: 5000,
}
export const rexLimits = {
  timeoutMs: 8000,
  readyAttempts: 600,
  readyIntervalMs: 50,
  screenTail: 1600,
  echoTail: 16,
  echoAttempts: 12,
  firstEchoMs: 280,
  echoIntervalMs: 100,
  viewIntervalMs: 220,
}
export const discoveryLimits = { versionTimeoutMs: 4000, concurrency: 3, versionBytes: 16384 }
