---- MODULE pcr_c_dwriteapv ----
(* 陽性対照（DeclineIsClean）: 承認が動いている依頼で断られるときに課題に書く。承認の断りは起動の直前の読み直しで計画が変わったときだけ課題に書いてよい。 *)
EXTENDS pc_report
====
