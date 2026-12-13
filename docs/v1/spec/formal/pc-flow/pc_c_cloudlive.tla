---- MODULE pc_c_cloudlive ----
EXTENDS pc
LiveAtMostOneAll == \A c \in Chs : Cardinality(LiveIn(c)) <= 1
====
