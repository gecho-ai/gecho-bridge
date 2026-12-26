/** 单次采集的超时。等用户登录或验证时暂停计时，不会因为用户动作慢而判超时。 */
function createAttemptTimer(limitMs, onTimeout) {
  let remaining = limitMs;
  let startedAt = 0;
  let timer = null;

  const resume = () => {
    if (timer || remaining === null) return;
    startedAt = Date.now();
    timer = setTimeout(() => { remaining = null; timer = null; onTimeout(); }, remaining);
  };
  const pause = () => {
    if (!timer) return;
    clearTimeout(timer);
    timer = null;
    remaining = Math.max(0, remaining - (Date.now() - startedAt));
  };
  const stop = () => {
    clearTimeout(timer);
    timer = null;
    remaining = null;
  };

  resume();
  return { pause, resume, stop };
}

module.exports = { createAttemptTimer };
