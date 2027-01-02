"use strict";

// 各平台字段不同，这里统一成内容、商品、账号、评论四种条目，供文字摘要、页面、排序和对比共用。
// 原始数据不变；没有采到的数量是 null，不是 0。

const METRICS = {
  plays: { label: "播放", fields: ["playCount", "play_count", "viewCount", "view_count"] },
  likes: { label: "赞", fields: ["likeCount", "like_count"] },
  comments: { label: "评论", fields: ["commentCount", "comment_count", "replyCount"] },
  shares: { label: "分享", fields: ["shareCount", "share_count", "retweetCount"] },
  score: { label: "得分", fields: ["score"] },
  sold: { label: "销量", fields: ["soldCount", "sold_count", "boughtRecentlyCount"] },
  reviews: { label: "评价数", fields: ["reviewCount", "review_count"] },
  rating: { label: "评分", fields: ["rating"] },
  followers: { label: "粉丝", fields: ["followerCount", "authorFollowerCount", "author_follower_count", "subscriberCount"] }
};
const METRIC_NAMES = Object.keys(METRICS);

const KIND_METRICS = {
  content: ["plays", "likes", "comments", "shares", "score"],
  product: ["rating", "reviews", "sold"],
  account: ["followers", "likes"],
  comment: ["rating", "likes", "score"]
};

const CONTENT_FIELDS = ["title", "text", "body", "videoUrl", "video_url", "video_id", ...METRICS.plays.fields, "publishedAt"];
const isPresent = (value) => value !== undefined && value !== null && value !== "";
const pick = (item, names) => item[names.find((name) => isPresent(item[name]))];
/** X 返回的正文带有这三种转义。 */
const HTML_ENTITIES = { "&lt;": "<", "&gt;": ">", "&amp;": "&" };
const toText = (value, max) => (isPresent(value) && typeof value !== "object"
  ? String(value).replace(/&(?:lt|gt|amp);/g, (entity) => HTML_ENTITIES[entity]).replace(/\s+/g, " ").trim().slice(0, max) : "");
const toUrl = (value) => (typeof value === "string" && /^https?:\/\//i.test(value) ? value : "");

function toNumber(value) {
  if (!isPresent(value) || typeof value === "object" || typeof value === "boolean") return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

function readMetric(item, name) {
  const field = METRICS[name].fields.find((key) => isPresent(item[key]));
  if (!field) return null;
  // 扩展为兼容旧结果会补 0，同时记录这个数量其实没有读到。
  const evidence = item.countEvidence?.[field]?.status;
  if (evidence && evidence !== "observed") return null;
  const value = toNumber(item[field]);
  // 没有评价的商品，平台返回的评分是 0，不代表零分。
  return name === "rating" && value === 0 ? null : value;
}

/** 读取价格数字，兼容 $1,299.00、1.299,00 €、39,99；区间取最低价。 */
function toPrice(value) {
  const match = String(isPresent(value) ? value : "").match(/\d[\d.,\s\u00a0]*/);
  if (!match) return null;
  let text = match[0].replace(/[\s\u00a0]/g, "").replace(/[.,]+$/, "");
  const decimal = text.match(/[.,](\d{1,2})$/);
  text = decimal ? `${text.slice(0, decimal.index).replace(/[.,]/g, "")}.${decimal[1]}` : text.replace(/[.,]/g, "");
  return toNumber(text);
}

function kindOf(item, action) {
  if (!item || typeof item !== "object" || item.error === true || /insight|semrush|ahrefs/.test(action)) return "";
  if (/_reviews$/.test(action) || Number(item.depth) > 0 || (item.role && item.role !== "main")) return "comment";
  if (isPresent(item.asin) || isPresent(item.price) || isPresent(item.productUrl) || isPresent(item.product_id)) return "product";
  // 视频和帖子可以没有标题，但会带作者的粉丝数，不能因此当成账号。
  if (isPresent(pick(item, CONTENT_FIELDS))) return "content";
  return isPresent(pick(item, METRICS.followers.fields)) ? "account" : "";
}

/** index 是条目在原始结果里的位置，勾选和读取都用它。无法识别的数据返回 null。 */
function toEntity(item, index, action = "") {
  const kind = kindOf(item, action);
  if (!kind) return null;
  const media = Array.isArray(item.mediaUrls) ? item.mediaUrls[0] : "";
  const name = toText(pick(item, ["authorName", "nickname", "author"]), 80);
  const title = kind === "account" ? name : toText(pick(item, ["title", "product_name", "text"]), 300);
  const body = kind === "comment" ? toText(pick(item, ["body", "text"]), 500) : "";
  return {
    index,
    kind,
    id: toText(pick(item, ["id", "asin", "video_id", "product_id"]), 200),
    title: title || body.slice(0, 300),
    ...(body && body !== title ? { body } : {}),
    author: toText(pick(item, ["author", "uniqueId", "userId", "nickname", "authorName"]), 80),
    url: toUrl(pick(item, ["productUrl", "url", "videoUrl", "video_url", "channelUrl"].filter((key) => toUrl(item[key])))),
    cover: toUrl(pick(item, ["cover", "cover_url", "mainImg", "imageUrl", "authorAvatar"]) || media),
    publishedAt: toText(pick(item, ["publishedAt", "date", "createdAt", "publishedText"]), 80),
    ...(kind === "product" ? {
      price: toText(item.price, 40),
      currency: toText(item.currency, 8),
      shop: toText(pick(item, ["shopName", "shop_name", "seller", "brand"]), 80)
    } : {}),
    metrics: Object.fromEntries(KIND_METRICS[kind].map((metric) => [metric, readMetric(item, metric)]))
  };
}

/** 排序和对比用的数值；没有时返回 null。 */
function valueOf(item, name) {
  if (name === "price") return toPrice(item.price);
  if (name === "publishedAt") return Date.parse(item.publishedAt || item.createdAt || "") || null;
  return METRICS[name] ? readMetric(item, name) : null;
}

/** 一条结果写成一行文字。 */
function describeEntity(entity) {
  const metrics = Object.entries(entity.metrics).filter(([, value]) => value !== null).map(([name, value]) => `${METRICS[name].label} ${value}`);
  const parts = [
    entity.title || "（无标题）",
    entity.price && `${entity.price}${entity.currency && !entity.price.includes(entity.currency) ? ` ${entity.currency}` : ""}`,
    entity.shop,
    entity.author && entity.kind !== "account" && `@${entity.author}`,
    metrics.join(" "),
    entity.body,
    entity.publishedAt.slice(0, 10),
    entity.url
  ];
  return `${entity.index + 1}. ${parts.filter(Boolean).join("｜")}`;
}

module.exports = { KIND_METRICS, METRICS, METRIC_NAMES, describeEntity, toEntity, valueOf };
