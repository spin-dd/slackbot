---- MODULE cloud_o_order2 ----
\* 観察のモデル（本体の判定に入れない）: cloud_o_order と同じ順で、同じ課題に作業を頼むコメントが 2 本付く（workflow が 2 本）。
\* 届いた順の規則を外す（Arrival <- Off）と、コメントを先に付けて止まった依頼を後の依頼が追い越す。届いた順の規則があれば到達しない。
EXTENDS cloud
TwoAsked == \A a, b \in Msgs : (a # b /\ Issue(a) = Issue(b)) => ~(st[a] = "zwrote" /\ run[a] # "none" /\ st[b] = "working" /\ run[b] # "none")
====
