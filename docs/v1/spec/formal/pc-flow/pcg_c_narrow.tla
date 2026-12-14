---- MODULE pcg_c_narrow ----
\* 読み方の対照: 案内の一文を「打ち切った」の文（local で止められたとき）にだけ添え、止められなかった（cloud）の文には添えない（NoteScope = stopped）。
\* request.md:548・:561 を字句どおりに読むとこうなり、上限の前に付いた結果のコメントを案内なしで打ち切る（範囲の中の反例）。構成は pcg_cloud と同じ
EXTENDS pcg
M2 == LET s == <<"m1", "m3">> IN { s[i] : i \in 1..2 }
====
