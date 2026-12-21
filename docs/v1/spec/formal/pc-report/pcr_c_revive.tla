---- MODULE pcr_c_revive ----
(* 陽性対照（InstForward）: 断った発言を、動いている依頼が終わったら自動で動かす（原則 P-3 に反する）。終わりの状態から戻るはず。 *)
EXTENDS pc_report
Revive(m) == /\ inst[m] = "declined"
            /\ ~Cp(ChanOf(ThreadOf(m)))
            /\ inst' = [inst EXCEPT ![m] = "accepted"]
            /\ UNCHANGED <<endk, epoch, posted, dcount, seen, ik, apv, accp, accd, fst, bound, phase, pc, bv, runs, wrote, launches, dreply, lw, hi, ce, stale, left, dleft, rd, dwhy>>
Next2 == Next \/ (\E m \in Msgs : Revive(m))
====
