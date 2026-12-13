---- MODULE dt ----
(* 共有の決定表 decision_table.csv の「発言が届いた」の行（1〜6・8〜10・12・13）を入力の全部の組み合わせで総当たりする。
   入力: f = bot の形（0 PC・1 クラウド）, c = チャンネルが設定にある, a = 許可リストにある, t = スレッドの中の発言,
   i = スレッドに対応する課題がある, cp = 同じチャンネルに先に届いた終わりでない依頼がある, ip = 同じ課題に同じ, ex = 実行の方法（0 cloud・1 local）。
   cp・ip・ex は表で - のとき何でもよい。i も t = 0 の行では - 。
   抜け = どの行にも当たらない入力、重なり = 2 行以上に当たる入力、使われない行 = どの入力にも当たらない行。
   出来事が時間の上限を超えた（7・11）と作業の終わりを待つ時間を過ぎた（14）の行は出来事が別なので、この入力と重ならない（手で確かめる）。
   PrintT は 入力数・抜けの数・重なりの数・使われない行の集合 の順。 *)
EXTENDS Naturals, FiniteSets, TLC
CONSTANTS Drop, Loose9

VARIABLE v
Init == v = 0
Next == v' = v

Bits == 0..1
Inputs == {[f |-> f, c |-> c, a |-> a, t |-> t, i |-> i, cp |-> cp, ip |-> ip, ex |-> ex] : f \in Bits, c \in Bits, a \in Bits, t \in Bits, i \in Bits, cp \in Bits, ip \in Bits, ex \in Bits}

Ok(x) == (x.c = 1) /\(x.a = 1)

M(k, x) ==
  IF k = 1 THEN (x.c = 0)
  ELSE IF k = 2 THEN (x.c = 1) /\(x.a = 0)
  ELSE IF k = 3 THEN Ok(x) /\(x.f = 0) /\(x.t = 0) /\(x.cp = 0) /\(x.ex = 0)
  ELSE IF k = 4 THEN Ok(x) /\(x.f = 0) /\(x.t = 0) /\(x.cp = 0) /\(x.ex = 1)
  ELSE IF k = 5 THEN Ok(x) /\(x.f = 0) /\(x.t = 1) /\(x.i = 1) /\(x.cp = 0)
  ELSE IF k = 6 THEN Ok(x) /\(x.f = 0) /\(x.t = 0) /\(x.cp = 1)
  ELSE IF k = 8 THEN Ok(x) /\(x.f = 1) /\(x.t = 0)
  ELSE IF k = 9 THEN Ok(x) /\(x.f = 1) /\(x.t = 1) /\(x.i = 1) /\((x.ip = 0) \/ Loose9)
  ELSE IF k = 10 THEN Ok(x) /\(x.f = 1) /\(x.t = 1) /\(x.i = 1) /\(x.ip = 1)
  ELSE IF k = 12 THEN Ok(x) /\(x.t = 1) /\(x.i = 0)
  ELSE IF k = 13 THEN Ok(x) /\(x.f = 0) /\(x.t = 1) /\(x.i = 1) /\(x.cp = 1)
  ELSE FALSE

Rows == {k \in {1, 2, 3, 4, 5, 6, 8, 9, 10, 12, 13} : k \notin Drop}
Hits(x) == {k \in Rows : M(k, x)}
Unc == {x \in Inputs : Hits(x) = {}}
Ovl == {x \in Inputs : Cardinality(Hits(x)) > 1}
Used == UNION {Hits(x) : x \in Inputs}
Unused == {k \in Rows : k \notin Used}

ASSUME PrintT(<<Cardinality(Inputs), Cardinality(Unc), Cardinality(Ovl), Unused>>)
NoGap == IF v = 0 THEN Unc = {} ELSE TRUE
NoOverlap == IF v = 0 THEN Ovl = {} ELSE TRUE
NoUnused == IF v = 0 THEN Unused = {} ELSE TRUE
====
