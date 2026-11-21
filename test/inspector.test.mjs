import test from "node:test";
import assert from "node:assert/strict";
import { redactScript } from "../src/inspector.mjs";
test("source inspector strips personal literals, numeric IDs, tokens and comments", () => {
  const source = `const password='synthetic-secret'; const pupilId=123456; /* synthetic-secret */ $.ajax({url:'/Messages/LoadMore?senderID=123456',type:'POST',data:{RecipientID:123456,Message:'synthetic-secret'}}); const html=\`synthetic-secret \${pupilId}\`;`;
  const safe = redactScript(source);
  assert.ok(!safe.includes("synthetic-secret"));
  assert.ok(!safe.includes("123456"));
  assert.ok(safe.includes("/Messages/LoadMore"));
  assert.ok(safe.includes("RecipientID"));
  assert.ok(safe.includes("POST"));
  assert.equal(
    redactScript("malformed syntax ( with private"),
    "// Script could not be safely parsed; original source withheld.",
  );
});
