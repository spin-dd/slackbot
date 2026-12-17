---- MODULE pcr_c_revive ----
(* 陽性対照（InstForward）: 断った発言を、動いている依頼が終わったら自動で動かす（原則 P-3 に反する）。終わりの状態から戻るはず。 *)
EXTENDS pc_report
Revive(m) == /\ inst[m] = "declined"
            /\ ~Cp(ChanOf(ThreadOf(m)))
            /\ inst' = [inst EXCEPT ![m] = "accepted"]
            /\ UNCHANGED <<ltg, bid, epoch, posted, pt, T, dcount, seen, ik, apv, accp, accd, fst, bound, bt, btf, phase, pc, bv, runs, wrote, launches, dreply, lw, lt, hi, ce, stale, left, dleft, rd, dwhy, sreply>>
Next2 == Next \/ (\E m \in Msgs : Revive(m))
====
