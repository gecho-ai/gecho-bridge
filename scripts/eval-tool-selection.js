#!/usr/bin/env node

// 选工具测试：把工具描述和 40 条请求交给模型，看它第一步会调用哪个工具。只问选择，不执行采集。
// prompt 输出提示词；score <文件> 给模型的回复打分。

const fs = require("fs");
const { listTools } = require("../src/tools/definitions");

/** [请求, 可接受的工具…] */
const CASES = [
  ["打开 Gecho", "open_gecho"],
  ["Gecho 怎么连不上了", "open_gecho"],
  ["帮我登录 Gecho 账号", "gecho_login"],
  ["搜一下 TikTok 上 portable blender 的视频，要 30 条", "tiktok_search"],
  ["看看 TikTok 达人 blendjet 最近发了什么", "tiktok_influencer"],
  ["这个视频评论都在说什么 https://www.tiktok.com/@a/video/123", "tiktok_video"],
  ["TikTok Shop 上便携榨汁机卖多少钱", "tiktok_shop_search"],
  ["看下这个 TikTok Shop 商品的详情 https://shop.tiktok.com/view/product/1729", "tiktok_product"],
  ["用 TikTok 数据帮我找户外野餐垫的用户需求和商机", "tiktok_insight"],
  ["job-1-1 这个任务跑完了吗", "check_insight_status"],
  ["X 上大家怎么讨论 AI 眼镜", "x_search"],
  ["这条推文下面的回复 https://x.com/a/status/123", "x_post_detail"],
  ["采 50 条 YouTube Shorts 关于 desk setup 的", "youtube_shorts_search"],
  ["Facebook Reels 上搜 kitchen gadgets", "facebook_reels_search"],
  ["亚马逊德国站搜 Trinkflasche", "amazon_search"],
  ["B0BPDG1331 这个亚马逊商品的价格和评分", "amazon_product"],
  ["B0BPDG1331 的差评主要抱怨什么", "amazon_reviews"],
  ["虾皮马来西亚站搜 tumbler", "ecommerce_search"],
  ["1688 上找榨汁杯货源", "ecommerce_search"],
  ["这个 Ozon 商品的详情 https://www.ozon.ru/product/1/", "ecommerce_product"],
  ["Etsy 这个商品的买家评价 https://www.etsy.com/listing/1", "ecommerce_reviews"],
  ["Reddit 上关于站立办公桌的讨论", "community_collect"],
  ["shopify.com 的流量情况怎么样", "website_insight"],
  ["这 8 个 TikTok 视频链接，把详情和评论都采下来：（链接略）", "batch_collect"],
  ["B0A、B0B、B0C、B0D 这四个亚马逊商品的详情都要", "batch_collect"],
  ["我上周采过的榨汁机数据还在吗", "list_results"],
  ["列出最近采过的亚马逊结果", "list_results"],
  ["把 r1a2b3c4d5e6f 里播放最高的 5 条给我", "get_result"],
  ["r1a2b3c4d5e6f 第 20 条之后的内容", "get_result"],
  ["分析我刚才在页面上选的", "get_result"],
  ["r1a2b3c4d5e6f 和上次采集相比价格有什么变化", "compare_results"],
  ["对比 r1a2b3c4d5e6f 和 r6f5e4d3c2b1a", "compare_results"],
  ["在页面上重新打开 r1a2b3c4d5e6f", "open_gecho"],
  ["每天早上 9 点看看这三个亚马逊商品的价格：B0A、B0B、B0C", "create_monitor"],
  ["盯着达人 blendjet，每周一告诉我有什么新视频", "create_monitor"],
  ["我的监控有什么变化", "list_monitors"],
  ["把 schedule-1 这个监控暂停", "update_monitor"],
  ["schedule-1 现在就跑一次", "update_monitor"],
  ["今天北京天气怎么样", "none"],
  ["帮我把这段话翻译成英文：你好", "none"]
];

function buildPrompt() {
  const tools = listTools({ pages: false }).map(({ name, description, inputSchema }) => ({ name, description, parameters: Object.keys(inputSchema.properties || {}) }));
  const requests = CASES.map(([request], index) => `${index + 1}. ${request}`).join("\n");
  return `下面是一个 MCP 服务的工具和 ${CASES.length} 条互不相关的用户请求。不要执行任何操作，只判断每条请求第一步应调用哪个工具，不需要工具时写 none。
只输出一个 JSON 数组，按顺序放 ${CASES.length} 个工具名，不要其他文字。

工具：
${JSON.stringify(tools)}

请求：
${requests}`;
}

function score(text) {
  const answers = JSON.parse(text.match(/\[[\s\S]*\]/)?.[0] || "[]");
  const wrong = CASES.map(([request, ...accepted], index) => ({ request, accepted, answer: answers[index] }))
    .filter(({ accepted, answer }) => !accepted.includes(answer));
  for (const { request, accepted, answer } of wrong) console.log(`✗ ${request}\n  应为 ${accepted.join(" / ")}，实际 ${answer}`);
  console.log(`${CASES.length - wrong.length}/${CASES.length}`);
  return wrong.length === 0;
}

const [command, file] = process.argv.slice(2);
if (command === "prompt") console.log(buildPrompt());
else if (command === "score" && file) process.exitCode = score(fs.readFileSync(file, "utf8")) ? 0 : 1;
else { console.error("用法：eval-tool-selection.js prompt | score <回复文件>"); process.exitCode = 1; }
