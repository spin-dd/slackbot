// 依頼できる人の判定（worker/src/access.ts）と課題に書く依頼者（worker/src/requester.ts）が PC の形と同じか。
import assert from "node:assert/strict";
import { test } from "node:test";
import * as pc from "../../src/access.js";
import * as pcAccept from "../../src/accept.js";
import * as pcRequester from "../../src/requester.js";
import * as wk from "../../worker/src/access.js";
import * as wkRequester from "../../worker/src/requester.js";
import * as wkText from "../../worker/src/text.js";

test("受付の依頼できる人の判定は PC の形と同じ", () => {
  const lists = [[], ["*"], ["U1"], ["*", "u1"]];
  for (const allowedUsers of lists) {
    for (const deniedUsers of [[], ["u1"], ["U2"]]) {
      for (const user of ["U1", "U2", "U3"]) assert.equal(wk.decideAccess({ allowedUsers, deniedUsers }, user), pc.decideAccess({ allowedUsers, deniedUsers }, user));
    }
  }
  const member = { id: "U1", team_id: "T1", deleted: false, is_bot: false, is_restricted: false, is_ultra_restricted: false };
  const users = [undefined, {}, member, { ...member, team_id: "T2" }, { ...member, team_id: "T2", enterprise_user: { teams: ["T1"] } }, { ...member, is_external: true }, { ...member, id: "USLACKBOT" }, { ...member, is_bot: undefined }, { ...member, deleted: undefined }, { ...member, is_sidekick_bot: true }];
  for (const user of users) {
    for (const team of ["T1", undefined]) assert.equal(wk.membershipOf(user, "U1", team), pc.membershipOf(user, "U1", team));
  }
});

test("受付が課題に書く依頼者は PC の形と同じ", () => {
  const users = [undefined, {}, { profile: { display_name: "", real_name: "実名" } }, { real_name: " a\u202eb " }, { profile: { display_name: "@Claude `x`" } }, { profile: { display_name: "あ".repeat(100) } }];
  for (const user of users) assert.equal(wkRequester.requesterText("U1", wkRequester.displayNameOf(user)), pcRequester.requesterText("U1", pcRequester.displayNameOf(user)));
  assert.equal(wkText.issueBody("a", "https://l", "U1"), pcAccept.issueBody("a", "https://l", "U1"));
  assert.equal(wkText.followUpBody("a", "https://l", "U1"), pcAccept.followUpBody("a", "https://l", "U1"));
});
