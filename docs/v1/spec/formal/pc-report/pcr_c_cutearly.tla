---- MODULE pcr_c_cutearly ----
(* 陽性対照（AfterNeedsLaunch）: bot が止まるとき、まだ Claude Code を起動していない承認（受け付けた・課題に書いた）も作業の後に進める（Q-D-108 の「承認でも Claude Code は起動しない」に反する）。 *)
EXTENDS pc_report
Mut == "cutearly"
====
