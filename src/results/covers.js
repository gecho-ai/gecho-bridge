"use strict";

// 工作台可以显示图片的域名，写进页面的内容安全策略，由宿主加载。
// 不由 Bridge 下载：很多用户的浏览器走代理而 Node 不走，下载会失败。
// 不在名单里的平台不显示封面。

const COVER_DOMAINS = [
  "https://*.tiktokcdn.com", "https://*.tiktokcdn-us.com", "https://*.tiktokcdn-eu.com", "https://*.ibyteimg.com",
  "https://pbs.twimg.com",
  "https://i.ytimg.com",
  "https://*.fbcdn.net",
  "https://m.media-amazon.com", "https://images-na.ssl-images-amazon.com",
  "https://*.alicdn.com",
  "https://*.susercontent.com",
  "https://i.etsystatic.com",
  "https://*.ozone.ru", "https://*.ozonstatic.cn",
  "https://i.redd.it", "https://preview.redd.it"
];

module.exports = { COVER_DOMAINS };
