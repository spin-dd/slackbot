---- MODULE pcr_r_startfail ----
(* 到達の確かめ: 起動の直前の読み直しを通ったのに Claude Code を起動できず失敗した承認が、作業の後になっているところまで届く（届いたら NoStartFailAfter が破れる。Q-S-089）。 *)
EXTENDS pc_report
====
