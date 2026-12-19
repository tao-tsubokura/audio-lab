# audio-lab

ブラウザの音の鳴らし方（`<audio>`・Web Audio）を、実機で試すためのページです。

https://tao-tsubokura.github.io/audio-lab/

## 試せること

1. **最初のタップでの起動**：ページを開いてから最初のタップで、`AudioContext.resume()` や `<audio>` の `play()` が通るかを記録します。
2. **Web Audio が動いているか**：`AudioContext` の状態と、時刻（`currentTime`）が進んでいるかを見ます。
3. **`<audio>` と Web Audio の比べ**：同じ音を、`<audio>` のまま・`<audio>` → `GainNode`・`AudioBuffer` の3通りで鳴らします。

試験音はページの中で作ります。手元のファイルや、CORS を許している URL の音でも試せます。

## 公開

`main` に push すると、GitHub Actions で `site/` を GitHub Pages に公開します。
