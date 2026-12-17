---- MODULE dt_c_unused ----
(* 陽性対照（NoUnused）: 13 行目の条件がどの入力にも当たらない形にする。 *)
EXTENDS dt
HitsX(x) == {k \in Rows : (k # 13) /\ M(k, x)}
====
