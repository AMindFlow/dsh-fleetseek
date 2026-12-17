# #353 Host/Web 四格验收原始 JSON

来源：workflow [linux-host-acceptance-060 run 50067981453](https://github.com/AMindFlow/dsh-fleetseek/actions/runs/50067981453)，head `f427e594d5d0c558cbd17249ccf3ba02021353ee`。

- x64 artifact id 17122662367（zip sha256 `5b28be35411cbfd05bf5a6f96b91e3c58735c4c90ec7fdc29a49b388a958679f`）
- arm64 artifact id 17124435580（zip sha256 `d81aaa4a625cde3f1149e5e2d5e7e1f0ed1cdb8a9fa6c73fbc4e4f5d436d152b`）
- 四份 JSON 由 `gh run download` 取得后原样复制；Host 日志的 token 在生成报告时已由 harness 脱敏为 `token=[REDACTED]`，不含 cookie/凭据。
- 对文件自身的校验：在该目录下 `sha256sum -c SHA256SUMS`（清单路径含 `docs/project/evidence/...`，请从仓库根运行）。
