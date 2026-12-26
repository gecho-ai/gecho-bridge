/** 结果文件名。同一关键词查不同国家时带上国家，避免互相覆盖。 */
function buildResultFileName(action, params, toSafeFileName) {
  const target = params.uniqueId || params.query || params.product_url || params.url || params.seller_id;
  const prefix = target ? `${toSafeFileName(action)}_` : "";
  const country = target && params.country ? `_${toSafeFileName(params.country)}` : "";
  return `${prefix}${toSafeFileName(target || action)}${country}_results.json`;
}

module.exports = { buildResultFileName };
