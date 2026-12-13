---- MODULE pcq ----
\* 周 5 の 2 回目: Q-S-047（bot が異常終了して残った claude -p を、次の起動で止める）。pc.tla の Stop は、StopKills = FALSE のとき local の実行を止めずに残す（異常終了）。
\* 残った実行は、KillLeft（起動した bot が止める）か、pc.tla の Die（止められず、あとで自分で止まる）で消える。
EXTENDS pc

KillLeft(r) ==
  /\ stops >= 1 /\ Local(Chan(r))
  /\ live[r] /\ st[r] = "cut" /\ cause[r] = "stop"
  /\ live' = [live EXCEPT ![r] = FALSE]
  /\ UNCHANGED <<st, posted, late, expired, cause, issueN, comN, stamp, nextStamp, dup, cmts, attrib, stops>>

NextQ == Next \/ (\E r \in Msgs : KillLeft(r))
FairQ == Fair /\ (\A r \in Msgs : WF_vars(KillLeft(r)))
SpecQ == Init /\ [][NextQ]_vars /\ FairQ

\* Q-S-047・F7-10・F7-11: bot が止まったときに残った local の実行（cause = stop で live）が止まるまで、同じチャンネルの依頼を対応中に進めない
NoRunWhileStopLeft == \A m \in Msgs : st[m] = "running" =>
                        ~(\E w \in Msgs : Chan(w) = Chan(m) /\ Local(Chan(m)) /\ cause[w] = "stop" /\ live[w])
====
