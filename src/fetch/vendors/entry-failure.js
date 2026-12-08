// #246（#221，DR-6）提取商适配层共享错误类型——条目级失败（链与适配层共用）。
// 语义与 src/fetch/chain.js 原私有 EntryFailure 逐字一致（P0⑥ protocol 旗标 = 回报缺最终 URL，
// 终态码族由 runner 裁决）；适配层抛、链 catch， instanceof 判据同源。

/** 条目级失败（code 为 ENTRY_*、PAC_*、WEB_* 族之一，reason 已脱敏——不得含 URL 查询段/凭据/key 明文）。 */
export class EntryFailure extends Error {
  constructor(code, reason, protocol = false) {
    super(reason);
    this.name = "EntryFailure";
    this.code = code;
    if (protocol) this.protocol = true; // P0⑥ 协议违例标记（回报缺最终 URL）；终态码族由 runner 裁决
  }
}
