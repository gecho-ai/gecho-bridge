// 没有采完时，告诉用户怎样能采得更多。

const HINTS = {
  COMMENTS_NEED_SIGN_IN: "TikTok 当前没有登录，只能看到前面约 20 条评论。请用户在 Chrome 里登录 TikTok 后重试。",
  COMMENTS_RESTRICTED: "页面标有评论，但 TikTok 没有返回，通常是短时间采集太多被临时限制。请隔一段时间再采，或减少数量。",
  end_of_results: "页面显示没有更多结果，已经采完平台提供的全部内容。"
};
const HIDDEN_HINT = "采集窗口有一段时间被遮住或最小化，Chrome 会停止加载这样的页面。请让窗口露出一部分后重试，可以拿到更多。";

/** 接受结果的 meta，或批量结果里的一项。 */
function partialHint({ status, reason, pageHiddenMs } = {}) {
  if (status !== "partial") return "";
  const hints = [HINTS[reason], pageHiddenMs ? HIDDEN_HINT : ""].filter(Boolean);
  return hints.map((hint) => `💡 ${hint}\n`).join("");
}

module.exports = { partialHint };
