// A tiny test runner for macOS's built-in JavaScript (JXA): `osascript -l JavaScript tests/run.js` from the extension's folder.
ObjC.import("Foundation");
function read(path) {
  return $.NSString.stringWithContentsOfFileEncodingError($(path), $.NSUTF8StringEncoding, null).js;
}
const here = $.NSFileManager.defaultManager.currentDirectoryPath.js;
let passed = 0;
const failures = [];
function test(name, fn) {
  try {
    fn();
    passed += 1;
  } catch (e) {
    failures.push(name + ": " + e.message);
  }
}
function eq(actual, expected) {
  if (actual !== expected) throw new Error("expected " + JSON.stringify(expected) + " but got " + JSON.stringify(actual));
}
const self = this;
eval(read(here + "/lib/parse.js"));
const SalesParse = self.SalesParse || globalThis.SalesParse;
eval(read(here + "/tests/parse_test.js"));
(passed + " passed" + (failures.length ? ", " + failures.length + " FAILED:\n  " + failures.join("\n  ") : ""));
