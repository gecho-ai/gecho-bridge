#!/usr/bin/env node
var __getOwnPropNames = Object.getOwnPropertyNames;
var __commonJS = (cb, mod) => function __require() {
  return mod || (0, cb[__getOwnPropNames(cb)[0]])((mod = { exports: {} }).exports, mod), mod.exports;
};

// node_modules/ws/lib/constants.js
var require_constants = __commonJS({
  "node_modules/ws/lib/constants.js"(exports2, module2) {
    "use strict";
    var BINARY_TYPES = ["nodebuffer", "arraybuffer", "fragments"];
    var hasBlob = typeof Blob !== "undefined";
    if (hasBlob) BINARY_TYPES.push("blob");
    module2.exports = {
      BINARY_TYPES,
      CLOSE_TIMEOUT: 3e4,
      EMPTY_BUFFER: Buffer.alloc(0),
      GUID: "258EAFA5-E914-47DA-95CA-C5AB0DC85B11",
      hasBlob,
      kForOnEventAttribute: Symbol("kIsForOnEventAttribute"),
      kListener: Symbol("kListener"),
      kStatusCode: Symbol("status-code"),
      kWebSocket: Symbol("websocket"),
      NOOP: () => {
      }
    };
  }
});

// node_modules/ws/lib/buffer-util.js
var require_buffer_util = __commonJS({
  "node_modules/ws/lib/buffer-util.js"(exports2, module2) {
    "use strict";
    var { EMPTY_BUFFER } = require_constants();
    var FastBuffer = Buffer[Symbol.species];
    function concat(list, totalLength) {
      if (list.length === 0) return EMPTY_BUFFER;
      if (list.length === 1) return list[0];
      const target = Buffer.allocUnsafe(totalLength);
      let offset = 0;
      for (let i = 0; i < list.length; i++) {
        const buf = list[i];
        target.set(buf, offset);
        offset += buf.length;
      }
      if (offset < totalLength) {
        return new FastBuffer(target.buffer, target.byteOffset, offset);
      }
      return target;
    }
    function _mask(source, mask, output, offset, length) {
      for (let i = 0; i < length; i++) {
        output[offset + i] = source[i] ^ mask[i & 3];
      }
    }
    function _unmask(buffer, mask) {
      for (let i = 0; i < buffer.length; i++) {
        buffer[i] ^= mask[i & 3];
      }
    }
    function toArrayBuffer(buf) {
      if (buf.length === buf.buffer.byteLength) {
        return buf.buffer;
      }
      return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length);
    }
    function toBuffer(data) {
      toBuffer.readOnly = true;
      if (Buffer.isBuffer(data)) return data;
      let buf;
      if (data instanceof ArrayBuffer) {
        buf = new FastBuffer(data);
      } else if (ArrayBuffer.isView(data)) {
        buf = new FastBuffer(data.buffer, data.byteOffset, data.byteLength);
      } else {
        buf = Buffer.from(data);
        toBuffer.readOnly = false;
      }
      return buf;
    }
    module2.exports = {
      concat,
      mask: _mask,
      toArrayBuffer,
      toBuffer,
      unmask: _unmask
    };
    if (!process.env.WS_NO_BUFFER_UTIL) {
      try {
        const bufferUtil = require("bufferutil");
        module2.exports.mask = function(source, mask, output, offset, length) {
          if (length < 48) _mask(source, mask, output, offset, length);
          else bufferUtil.mask(source, mask, output, offset, length);
        };
        module2.exports.unmask = function(buffer, mask) {
          if (buffer.length < 32) _unmask(buffer, mask);
          else bufferUtil.unmask(buffer, mask);
        };
      } catch (e) {
      }
    }
  }
});

// node_modules/ws/lib/limiter.js
var require_limiter = __commonJS({
  "node_modules/ws/lib/limiter.js"(exports2, module2) {
    "use strict";
    var kDone = Symbol("kDone");
    var kRun = Symbol("kRun");
    var Limiter = class {
      /**
       * Creates a new `Limiter`.
       *
       * @param {Number} [concurrency=Infinity] The maximum number of jobs allowed
       *     to run concurrently
       */
      constructor(concurrency) {
        this[kDone] = () => {
          this.pending--;
          this[kRun]();
        };
        this.concurrency = concurrency || Infinity;
        this.jobs = [];
        this.pending = 0;
      }
      /**
       * Adds a job to the queue.
       *
       * @param {Function} job The job to run
       * @public
       */
      add(job) {
        this.jobs.push(job);
        this[kRun]();
      }
      /**
       * Removes a job from the queue and runs it if possible.
       *
       * @private
       */
      [kRun]() {
        if (this.pending === this.concurrency) return;
        if (this.jobs.length) {
          const job = this.jobs.shift();
          this.pending++;
          job(this[kDone]);
        }
      }
    };
    module2.exports = Limiter;
  }
});

// node_modules/ws/lib/permessage-deflate.js
var require_permessage_deflate = __commonJS({
  "node_modules/ws/lib/permessage-deflate.js"(exports2, module2) {
    "use strict";
    var zlib = require("zlib");
    var bufferUtil = require_buffer_util();
    var Limiter = require_limiter();
    var { kStatusCode } = require_constants();
    var FastBuffer = Buffer[Symbol.species];
    var TRAILER = Buffer.from([0, 0, 255, 255]);
    var kPerMessageDeflate = Symbol("permessage-deflate");
    var kTotalLength = Symbol("total-length");
    var kCallback = Symbol("callback");
    var kBuffers = Symbol("buffers");
    var kError = Symbol("error");
    var zlibLimiter;
    var PerMessageDeflate = class {
      /**
       * Creates a PerMessageDeflate instance.
       *
       * @param {Object} [options] Configuration options
       * @param {(Boolean|Number)} [options.clientMaxWindowBits] Advertise support
       *     for, or request, a custom client window size
       * @param {Boolean} [options.clientNoContextTakeover=false] Advertise/
       *     acknowledge disabling of client context takeover
       * @param {Number} [options.concurrencyLimit=10] The number of concurrent
       *     calls to zlib
       * @param {Boolean} [options.isServer=false] Create the instance in either
       *     server or client mode
       * @param {Number} [options.maxPayload=0] The maximum allowed message length
       * @param {(Boolean|Number)} [options.serverMaxWindowBits] Request/confirm the
       *     use of a custom server window size
       * @param {Boolean} [options.serverNoContextTakeover=false] Request/accept
       *     disabling of server context takeover
       * @param {Number} [options.threshold=1024] Size (in bytes) below which
       *     messages should not be compressed if context takeover is disabled
       * @param {Object} [options.zlibDeflateOptions] Options to pass to zlib on
       *     deflate
       * @param {Object} [options.zlibInflateOptions] Options to pass to zlib on
       *     inflate
       */
      constructor(options) {
        this._options = options || {};
        this._threshold = this._options.threshold !== void 0 ? this._options.threshold : 1024;
        this._maxPayload = this._options.maxPayload | 0;
        this._isServer = !!this._options.isServer;
        this._deflate = null;
        this._inflate = null;
        this.params = null;
        if (!zlibLimiter) {
          const concurrency = this._options.concurrencyLimit !== void 0 ? this._options.concurrencyLimit : 10;
          zlibLimiter = new Limiter(concurrency);
        }
      }
      /**
       * @type {String}
       */
      static get extensionName() {
        return "permessage-deflate";
      }
      /**
       * Create an extension negotiation offer.
       *
       * @return {Object} Extension parameters
       * @public
       */
      offer() {
        const params = {};
        if (this._options.serverNoContextTakeover) {
          params.server_no_context_takeover = true;
        }
        if (this._options.clientNoContextTakeover) {
          params.client_no_context_takeover = true;
        }
        if (this._options.serverMaxWindowBits) {
          params.server_max_window_bits = this._options.serverMaxWindowBits;
        }
        if (this._options.clientMaxWindowBits) {
          params.client_max_window_bits = this._options.clientMaxWindowBits;
        } else if (this._options.clientMaxWindowBits == null) {
          params.client_max_window_bits = true;
        }
        return params;
      }
      /**
       * Accept an extension negotiation offer/response.
       *
       * @param {Array} configurations The extension negotiation offers/reponse
       * @return {Object} Accepted configuration
       * @public
       */
      accept(configurations) {
        configurations = this.normalizeParams(configurations);
        this.params = this._isServer ? this.acceptAsServer(configurations) : this.acceptAsClient(configurations);
        return this.params;
      }
      /**
       * Releases all resources used by the extension.
       *
       * @public
       */
      cleanup() {
        if (this._inflate) {
          this._inflate.close();
          this._inflate = null;
        }
        if (this._deflate) {
          const callback = this._deflate[kCallback];
          this._deflate.close();
          this._deflate = null;
          if (callback) {
            callback(
              new Error(
                "The deflate stream was closed while data was being processed"
              )
            );
          }
        }
      }
      /**
       *  Accept an extension negotiation offer.
       *
       * @param {Array} offers The extension negotiation offers
       * @return {Object} Accepted configuration
       * @private
       */
      acceptAsServer(offers) {
        const opts = this._options;
        const accepted = offers.find((params) => {
          if (opts.serverNoContextTakeover === false && params.server_no_context_takeover || params.server_max_window_bits && (opts.serverMaxWindowBits === false || typeof opts.serverMaxWindowBits === "number" && opts.serverMaxWindowBits > params.server_max_window_bits) || typeof opts.clientMaxWindowBits === "number" && (typeof params.client_max_window_bits === "number" ? opts.clientMaxWindowBits > params.client_max_window_bits : !params.client_max_window_bits)) {
            return false;
          }
          return true;
        });
        if (!accepted) {
          throw new Error("None of the extension offers can be accepted");
        }
        if (opts.serverNoContextTakeover) {
          accepted.server_no_context_takeover = true;
        }
        if (opts.clientNoContextTakeover) {
          accepted.client_no_context_takeover = true;
        }
        if (typeof opts.serverMaxWindowBits === "number") {
          accepted.server_max_window_bits = opts.serverMaxWindowBits;
        }
        if (typeof opts.clientMaxWindowBits === "number") {
          accepted.client_max_window_bits = opts.clientMaxWindowBits;
        } else if (accepted.client_max_window_bits === true || opts.clientMaxWindowBits === false) {
          delete accepted.client_max_window_bits;
        }
        return accepted;
      }
      /**
       * Accept the extension negotiation response.
       *
       * @param {Array} response The extension negotiation response
       * @return {Object} Accepted configuration
       * @private
       */
      acceptAsClient(response) {
        const params = response[0];
        if (this._options.clientNoContextTakeover === false && params.client_no_context_takeover) {
          throw new Error('Unexpected parameter "client_no_context_takeover"');
        }
        if (!params.client_max_window_bits) {
          if (typeof this._options.clientMaxWindowBits === "number") {
            params.client_max_window_bits = this._options.clientMaxWindowBits;
          }
        } else if (this._options.clientMaxWindowBits === false || typeof this._options.clientMaxWindowBits === "number" && params.client_max_window_bits > this._options.clientMaxWindowBits) {
          throw new Error(
            'Unexpected or invalid parameter "client_max_window_bits"'
          );
        }
        return params;
      }
      /**
       * Normalize parameters.
       *
       * @param {Array} configurations The extension negotiation offers/reponse
       * @return {Array} The offers/response with normalized parameters
       * @private
       */
      normalizeParams(configurations) {
        configurations.forEach((params) => {
          Object.keys(params).forEach((key) => {
            let value = params[key];
            if (value.length > 1) {
              throw new Error(`Parameter "${key}" must have only a single value`);
            }
            value = value[0];
            if (key === "client_max_window_bits") {
              if (value !== true) {
                const num = +value;
                if (!Number.isInteger(num) || num < 8 || num > 15) {
                  throw new TypeError(
                    `Invalid value for parameter "${key}": ${value}`
                  );
                }
                value = num;
              } else if (!this._isServer) {
                throw new TypeError(
                  `Invalid value for parameter "${key}": ${value}`
                );
              }
            } else if (key === "server_max_window_bits") {
              const num = +value;
              if (!Number.isInteger(num) || num < 8 || num > 15) {
                throw new TypeError(
                  `Invalid value for parameter "${key}": ${value}`
                );
              }
              value = num;
            } else if (key === "client_no_context_takeover" || key === "server_no_context_takeover") {
              if (value !== true) {
                throw new TypeError(
                  `Invalid value for parameter "${key}": ${value}`
                );
              }
            } else {
              throw new Error(`Unknown parameter "${key}"`);
            }
            params[key] = value;
          });
        });
        return configurations;
      }
      /**
       * Decompress data. Concurrency limited.
       *
       * @param {Buffer} data Compressed data
       * @param {Boolean} fin Specifies whether or not this is the last fragment
       * @param {Function} callback Callback
       * @public
       */
      decompress(data, fin, callback) {
        zlibLimiter.add((done) => {
          this._decompress(data, fin, (err, result) => {
            done();
            callback(err, result);
          });
        });
      }
      /**
       * Compress data. Concurrency limited.
       *
       * @param {(Buffer|String)} data Data to compress
       * @param {Boolean} fin Specifies whether or not this is the last fragment
       * @param {Function} callback Callback
       * @public
       */
      compress(data, fin, callback) {
        zlibLimiter.add((done) => {
          this._compress(data, fin, (err, result) => {
            done();
            callback(err, result);
          });
        });
      }
      /**
       * Decompress data.
       *
       * @param {Buffer} data Compressed data
       * @param {Boolean} fin Specifies whether or not this is the last fragment
       * @param {Function} callback Callback
       * @private
       */
      _decompress(data, fin, callback) {
        const endpoint = this._isServer ? "client" : "server";
        if (!this._inflate) {
          const key = `${endpoint}_max_window_bits`;
          const windowBits = typeof this.params[key] !== "number" ? zlib.Z_DEFAULT_WINDOWBITS : this.params[key];
          this._inflate = zlib.createInflateRaw({
            ...this._options.zlibInflateOptions,
            windowBits
          });
          this._inflate[kPerMessageDeflate] = this;
          this._inflate[kTotalLength] = 0;
          this._inflate[kBuffers] = [];
          this._inflate.on("error", inflateOnError);
          this._inflate.on("data", inflateOnData);
        }
        this._inflate[kCallback] = callback;
        this._inflate.write(data);
        if (fin) this._inflate.write(TRAILER);
        this._inflate.flush(() => {
          const err = this._inflate[kError];
          if (err) {
            this._inflate.close();
            this._inflate = null;
            callback(err);
            return;
          }
          const data2 = bufferUtil.concat(
            this._inflate[kBuffers],
            this._inflate[kTotalLength]
          );
          if (this._inflate._readableState.endEmitted) {
            this._inflate.close();
            this._inflate = null;
          } else {
            this._inflate[kTotalLength] = 0;
            this._inflate[kBuffers] = [];
            if (fin && this.params[`${endpoint}_no_context_takeover`]) {
              this._inflate.reset();
            }
          }
          callback(null, data2);
        });
      }
      /**
       * Compress data.
       *
       * @param {(Buffer|String)} data Data to compress
       * @param {Boolean} fin Specifies whether or not this is the last fragment
       * @param {Function} callback Callback
       * @private
       */
      _compress(data, fin, callback) {
        const endpoint = this._isServer ? "server" : "client";
        if (!this._deflate) {
          const key = `${endpoint}_max_window_bits`;
          const windowBits = typeof this.params[key] !== "number" ? zlib.Z_DEFAULT_WINDOWBITS : this.params[key];
          this._deflate = zlib.createDeflateRaw({
            ...this._options.zlibDeflateOptions,
            windowBits
          });
          this._deflate[kTotalLength] = 0;
          this._deflate[kBuffers] = [];
          this._deflate.on("data", deflateOnData);
        }
        this._deflate[kCallback] = callback;
        this._deflate.write(data);
        this._deflate.flush(zlib.Z_SYNC_FLUSH, () => {
          if (!this._deflate) {
            return;
          }
          let data2 = bufferUtil.concat(
            this._deflate[kBuffers],
            this._deflate[kTotalLength]
          );
          if (fin) {
            data2 = new FastBuffer(data2.buffer, data2.byteOffset, data2.length - 4);
          }
          this._deflate[kCallback] = null;
          this._deflate[kTotalLength] = 0;
          this._deflate[kBuffers] = [];
          if (fin && this.params[`${endpoint}_no_context_takeover`]) {
            this._deflate.reset();
          }
          callback(null, data2);
        });
      }
    };
    module2.exports = PerMessageDeflate;
    function deflateOnData(chunk) {
      this[kBuffers].push(chunk);
      this[kTotalLength] += chunk.length;
    }
    function inflateOnData(chunk) {
      this[kTotalLength] += chunk.length;
      if (this[kPerMessageDeflate]._maxPayload < 1 || this[kTotalLength] <= this[kPerMessageDeflate]._maxPayload) {
        this[kBuffers].push(chunk);
        return;
      }
      this[kError] = new RangeError("Max payload size exceeded");
      this[kError].code = "WS_ERR_UNSUPPORTED_MESSAGE_LENGTH";
      this[kError][kStatusCode] = 1009;
      this.removeListener("data", inflateOnData);
      this.reset();
    }
    function inflateOnError(err) {
      this[kPerMessageDeflate]._inflate = null;
      if (this[kError]) {
        this[kCallback](this[kError]);
        return;
      }
      err[kStatusCode] = 1007;
      this[kCallback](err);
    }
  }
});

// node_modules/ws/lib/validation.js
var require_validation = __commonJS({
  "node_modules/ws/lib/validation.js"(exports2, module2) {
    "use strict";
    var { isUtf8 } = require("buffer");
    var { hasBlob } = require_constants();
    var tokenChars = [
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      // 0 - 15
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      // 16 - 31
      0,
      1,
      0,
      1,
      1,
      1,
      1,
      1,
      0,
      0,
      1,
      1,
      0,
      1,
      1,
      0,
      // 32 - 47
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      0,
      0,
      0,
      0,
      0,
      0,
      // 48 - 63
      0,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      // 64 - 79
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      0,
      0,
      0,
      1,
      1,
      // 80 - 95
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      // 96 - 111
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      0,
      1,
      0,
      1,
      0
      // 112 - 127
    ];
    function isValidStatusCode(code) {
      return code >= 1e3 && code <= 1014 && code !== 1004 && code !== 1005 && code !== 1006 || code >= 3e3 && code <= 4999;
    }
    function _isValidUTF8(buf) {
      const len = buf.length;
      let i = 0;
      while (i < len) {
        if ((buf[i] & 128) === 0) {
          i++;
        } else if ((buf[i] & 224) === 192) {
          if (i + 1 === len || (buf[i + 1] & 192) !== 128 || (buf[i] & 254) === 192) {
            return false;
          }
          i += 2;
        } else if ((buf[i] & 240) === 224) {
          if (i + 2 >= len || (buf[i + 1] & 192) !== 128 || (buf[i + 2] & 192) !== 128 || buf[i] === 224 && (buf[i + 1] & 224) === 128 || // Overlong
          buf[i] === 237 && (buf[i + 1] & 224) === 160) {
            return false;
          }
          i += 3;
        } else if ((buf[i] & 248) === 240) {
          if (i + 3 >= len || (buf[i + 1] & 192) !== 128 || (buf[i + 2] & 192) !== 128 || (buf[i + 3] & 192) !== 128 || buf[i] === 240 && (buf[i + 1] & 240) === 128 || // Overlong
          buf[i] === 244 && buf[i + 1] > 143 || buf[i] > 244) {
            return false;
          }
          i += 4;
        } else {
          return false;
        }
      }
      return true;
    }
    function isBlob(value) {
      return hasBlob && typeof value === "object" && typeof value.arrayBuffer === "function" && typeof value.type === "string" && typeof value.stream === "function" && (value[Symbol.toStringTag] === "Blob" || value[Symbol.toStringTag] === "File");
    }
    module2.exports = {
      isBlob,
      isValidStatusCode,
      isValidUTF8: _isValidUTF8,
      tokenChars
    };
    if (isUtf8) {
      module2.exports.isValidUTF8 = function(buf) {
        return buf.length < 24 ? _isValidUTF8(buf) : isUtf8(buf);
      };
    } else if (!process.env.WS_NO_UTF_8_VALIDATE) {
      try {
        const isValidUTF8 = require("utf-8-validate");
        module2.exports.isValidUTF8 = function(buf) {
          return buf.length < 32 ? _isValidUTF8(buf) : isValidUTF8(buf);
        };
      } catch (e) {
      }
    }
  }
});

// node_modules/ws/lib/receiver.js
var require_receiver = __commonJS({
  "node_modules/ws/lib/receiver.js"(exports2, module2) {
    "use strict";
    var { Writable } = require("stream");
    var PerMessageDeflate = require_permessage_deflate();
    var {
      BINARY_TYPES,
      EMPTY_BUFFER,
      kStatusCode,
      kWebSocket
    } = require_constants();
    var { concat, toArrayBuffer, unmask } = require_buffer_util();
    var { isValidStatusCode, isValidUTF8 } = require_validation();
    var FastBuffer = Buffer[Symbol.species];
    var GET_INFO = 0;
    var GET_PAYLOAD_LENGTH_16 = 1;
    var GET_PAYLOAD_LENGTH_64 = 2;
    var GET_MASK = 3;
    var GET_DATA = 4;
    var INFLATING = 5;
    var DEFER_EVENT = 6;
    var Receiver = class extends Writable {
      /**
       * Creates a Receiver instance.
       *
       * @param {Object} [options] Options object
       * @param {Boolean} [options.allowSynchronousEvents=true] Specifies whether
       *     any of the `'message'`, `'ping'`, and `'pong'` events can be emitted
       *     multiple times in the same tick
       * @param {String} [options.binaryType=nodebuffer] The type for binary data
       * @param {Object} [options.extensions] An object containing the negotiated
       *     extensions
       * @param {Boolean} [options.isServer=false] Specifies whether to operate in
       *     client or server mode
       * @param {Number} [options.maxBufferedChunks=0] The maximum number of
       *     buffered data chunks
       * @param {Number} [options.maxFragments=0] The maximum number of message
       *     fragments
       * @param {Number} [options.maxPayload=0] The maximum allowed message length
       * @param {Boolean} [options.skipUTF8Validation=false] Specifies whether or
       *     not to skip UTF-8 validation for text and close messages
       */
      constructor(options = {}) {
        super();
        this._allowSynchronousEvents = options.allowSynchronousEvents !== void 0 ? options.allowSynchronousEvents : true;
        this._binaryType = options.binaryType || BINARY_TYPES[0];
        this._extensions = options.extensions || {};
        this._isServer = !!options.isServer;
        this._maxBufferedChunks = options.maxBufferedChunks | 0;
        this._maxFragments = options.maxFragments | 0;
        this._maxPayload = options.maxPayload | 0;
        this._skipUTF8Validation = !!options.skipUTF8Validation;
        this[kWebSocket] = void 0;
        this._bufferedBytes = 0;
        this._buffers = [];
        this._compressed = false;
        this._payloadLength = 0;
        this._mask = void 0;
        this._fragmented = 0;
        this._masked = false;
        this._fin = false;
        this._opcode = 0;
        this._totalPayloadLength = 0;
        this._messageLength = 0;
        this._numFragments = 0;
        this._fragments = [];
        this._errored = false;
        this._loop = false;
        this._state = GET_INFO;
      }
      /**
       * Implements `Writable.prototype._write()`.
       *
       * @param {Buffer} chunk The chunk of data to write
       * @param {String} encoding The character encoding of `chunk`
       * @param {Function} cb Callback
       * @private
       */
      _write(chunk, encoding, cb) {
        if (this._opcode === 8 && this._state == GET_INFO) return cb();
        if (this._maxBufferedChunks > 0 && this._buffers.length >= this._maxBufferedChunks) {
          cb(
            this.createError(
              RangeError,
              "Too many buffered chunks",
              false,
              1008,
              "WS_ERR_TOO_MANY_BUFFERED_PARTS"
            )
          );
          return;
        }
        this._bufferedBytes += chunk.length;
        this._buffers.push(chunk);
        this.startLoop(cb);
      }
      /**
       * Consumes `n` bytes from the buffered data.
       *
       * @param {Number} n The number of bytes to consume
       * @return {Buffer} The consumed bytes
       * @private
       */
      consume(n) {
        this._bufferedBytes -= n;
        if (n === this._buffers[0].length) return this._buffers.shift();
        if (n < this._buffers[0].length) {
          const buf = this._buffers[0];
          this._buffers[0] = new FastBuffer(
            buf.buffer,
            buf.byteOffset + n,
            buf.length - n
          );
          return new FastBuffer(buf.buffer, buf.byteOffset, n);
        }
        const dst = Buffer.allocUnsafe(n);
        do {
          const buf = this._buffers[0];
          const offset = dst.length - n;
          if (n >= buf.length) {
            dst.set(this._buffers.shift(), offset);
          } else {
            dst.set(new Uint8Array(buf.buffer, buf.byteOffset, n), offset);
            this._buffers[0] = new FastBuffer(
              buf.buffer,
              buf.byteOffset + n,
              buf.length - n
            );
          }
          n -= buf.length;
        } while (n > 0);
        return dst;
      }
      /**
       * Starts the parsing loop.
       *
       * @param {Function} cb Callback
       * @private
       */
      startLoop(cb) {
        this._loop = true;
        do {
          switch (this._state) {
            case GET_INFO:
              this.getInfo(cb);
              break;
            case GET_PAYLOAD_LENGTH_16:
              this.getPayloadLength16(cb);
              break;
            case GET_PAYLOAD_LENGTH_64:
              this.getPayloadLength64(cb);
              break;
            case GET_MASK:
              this.getMask();
              break;
            case GET_DATA:
              this.getData(cb);
              break;
            case INFLATING:
            case DEFER_EVENT:
              this._loop = false;
              return;
          }
        } while (this._loop);
        if (!this._errored) cb();
      }
      /**
       * Reads the first two bytes of a frame.
       *
       * @param {Function} cb Callback
       * @private
       */
      getInfo(cb) {
        if (this._bufferedBytes < 2) {
          this._loop = false;
          return;
        }
        const buf = this.consume(2);
        if ((buf[0] & 48) !== 0) {
          const error = this.createError(
            RangeError,
            "RSV2 and RSV3 must be clear",
            true,
            1002,
            "WS_ERR_UNEXPECTED_RSV_2_3"
          );
          cb(error);
          return;
        }
        const compressed = (buf[0] & 64) === 64;
        if (compressed && !this._extensions[PerMessageDeflate.extensionName]) {
          const error = this.createError(
            RangeError,
            "RSV1 must be clear",
            true,
            1002,
            "WS_ERR_UNEXPECTED_RSV_1"
          );
          cb(error);
          return;
        }
        this._fin = (buf[0] & 128) === 128;
        this._opcode = buf[0] & 15;
        this._payloadLength = buf[1] & 127;
        if (this._opcode === 0) {
          if (compressed) {
            const error = this.createError(
              RangeError,
              "RSV1 must be clear",
              true,
              1002,
              "WS_ERR_UNEXPECTED_RSV_1"
            );
            cb(error);
            return;
          }
          if (!this._fragmented) {
            const error = this.createError(
              RangeError,
              "invalid opcode 0",
              true,
              1002,
              "WS_ERR_INVALID_OPCODE"
            );
            cb(error);
            return;
          }
          this._opcode = this._fragmented;
        } else if (this._opcode === 1 || this._opcode === 2) {
          if (this._fragmented) {
            const error = this.createError(
              RangeError,
              `invalid opcode ${this._opcode}`,
              true,
              1002,
              "WS_ERR_INVALID_OPCODE"
            );
            cb(error);
            return;
          }
          this._compressed = compressed;
        } else if (this._opcode > 7 && this._opcode < 11) {
          if (!this._fin) {
            const error = this.createError(
              RangeError,
              "FIN must be set",
              true,
              1002,
              "WS_ERR_EXPECTED_FIN"
            );
            cb(error);
            return;
          }
          if (compressed) {
            const error = this.createError(
              RangeError,
              "RSV1 must be clear",
              true,
              1002,
              "WS_ERR_UNEXPECTED_RSV_1"
            );
            cb(error);
            return;
          }
          if (this._payloadLength > 125 || this._opcode === 8 && this._payloadLength === 1) {
            const error = this.createError(
              RangeError,
              `invalid payload length ${this._payloadLength}`,
              true,
              1002,
              "WS_ERR_INVALID_CONTROL_PAYLOAD_LENGTH"
            );
            cb(error);
            return;
          }
        } else {
          const error = this.createError(
            RangeError,
            `invalid opcode ${this._opcode}`,
            true,
            1002,
            "WS_ERR_INVALID_OPCODE"
          );
          cb(error);
          return;
        }
        if (!this._fin && !this._fragmented) this._fragmented = this._opcode;
        this._masked = (buf[1] & 128) === 128;
        if (this._isServer) {
          if (!this._masked) {
            const error = this.createError(
              RangeError,
              "MASK must be set",
              true,
              1002,
              "WS_ERR_EXPECTED_MASK"
            );
            cb(error);
            return;
          }
        } else if (this._masked) {
          const error = this.createError(
            RangeError,
            "MASK must be clear",
            true,
            1002,
            "WS_ERR_UNEXPECTED_MASK"
          );
          cb(error);
          return;
        }
        if (this._payloadLength === 126) this._state = GET_PAYLOAD_LENGTH_16;
        else if (this._payloadLength === 127) this._state = GET_PAYLOAD_LENGTH_64;
        else this.haveLength(cb);
      }
      /**
       * Gets extended payload length (7+16).
       *
       * @param {Function} cb Callback
       * @private
       */
      getPayloadLength16(cb) {
        if (this._bufferedBytes < 2) {
          this._loop = false;
          return;
        }
        this._payloadLength = this.consume(2).readUInt16BE(0);
        this.haveLength(cb);
      }
      /**
       * Gets extended payload length (7+64).
       *
       * @param {Function} cb Callback
       * @private
       */
      getPayloadLength64(cb) {
        if (this._bufferedBytes < 8) {
          this._loop = false;
          return;
        }
        const buf = this.consume(8);
        const num = buf.readUInt32BE(0);
        if (num > Math.pow(2, 53 - 32) - 1) {
          const error = this.createError(
            RangeError,
            "Unsupported WebSocket frame: payload length > 2^53 - 1",
            false,
            1009,
            "WS_ERR_UNSUPPORTED_DATA_PAYLOAD_LENGTH"
          );
          cb(error);
          return;
        }
        this._payloadLength = num * Math.pow(2, 32) + buf.readUInt32BE(4);
        this.haveLength(cb);
      }
      /**
       * Payload length has been read.
       *
       * @param {Function} cb Callback
       * @private
       */
      haveLength(cb) {
        if (this._payloadLength && this._opcode < 8) {
          this._totalPayloadLength += this._payloadLength;
          if (this._totalPayloadLength > this._maxPayload && this._maxPayload > 0) {
            const error = this.createError(
              RangeError,
              "Max payload size exceeded",
              false,
              1009,
              "WS_ERR_UNSUPPORTED_MESSAGE_LENGTH"
            );
            cb(error);
            return;
          }
        }
        if (this._masked) this._state = GET_MASK;
        else this._state = GET_DATA;
      }
      /**
       * Reads mask bytes.
       *
       * @private
       */
      getMask() {
        if (this._bufferedBytes < 4) {
          this._loop = false;
          return;
        }
        this._mask = this.consume(4);
        this._state = GET_DATA;
      }
      /**
       * Reads data bytes.
       *
       * @param {Function} cb Callback
       * @private
       */
      getData(cb) {
        let data = EMPTY_BUFFER;
        if (this._payloadLength) {
          if (this._bufferedBytes < this._payloadLength) {
            this._loop = false;
            return;
          }
          data = this.consume(this._payloadLength);
          if (this._masked && (this._mask[0] | this._mask[1] | this._mask[2] | this._mask[3]) !== 0) {
            unmask(data, this._mask);
          }
        }
        if (this._opcode > 7) {
          this.controlMessage(data, cb);
          return;
        }
        if (this._maxFragments > 0 && ++this._numFragments > this._maxFragments) {
          const error = this.createError(
            RangeError,
            "Too many message fragments",
            false,
            1008,
            "WS_ERR_TOO_MANY_BUFFERED_PARTS"
          );
          cb(error);
          return;
        }
        if (this._compressed) {
          this._state = INFLATING;
          this.decompress(data, cb);
          return;
        }
        if (data.length) {
          this._messageLength = this._totalPayloadLength;
          this._fragments.push(data);
        }
        this.dataMessage(cb);
      }
      /**
       * Decompresses data.
       *
       * @param {Buffer} data Compressed data
       * @param {Function} cb Callback
       * @private
       */
      decompress(data, cb) {
        const perMessageDeflate = this._extensions[PerMessageDeflate.extensionName];
        perMessageDeflate.decompress(data, this._fin, (err, buf) => {
          if (err) return cb(err);
          if (buf.length) {
            this._messageLength += buf.length;
            if (this._messageLength > this._maxPayload && this._maxPayload > 0) {
              const error = this.createError(
                RangeError,
                "Max payload size exceeded",
                false,
                1009,
                "WS_ERR_UNSUPPORTED_MESSAGE_LENGTH"
              );
              cb(error);
              return;
            }
            this._fragments.push(buf);
          }
          this.dataMessage(cb);
          if (this._state === GET_INFO) this.startLoop(cb);
        });
      }
      /**
       * Handles a data message.
       *
       * @param {Function} cb Callback
       * @private
       */
      dataMessage(cb) {
        if (!this._fin) {
          this._state = GET_INFO;
          return;
        }
        const messageLength = this._messageLength;
        const fragments = this._fragments;
        this._totalPayloadLength = 0;
        this._messageLength = 0;
        this._fragmented = 0;
        this._numFragments = 0;
        this._fragments = [];
        if (this._opcode === 2) {
          let data;
          if (this._binaryType === "nodebuffer") {
            data = concat(fragments, messageLength);
          } else if (this._binaryType === "arraybuffer") {
            data = toArrayBuffer(concat(fragments, messageLength));
          } else if (this._binaryType === "blob") {
            data = new Blob(fragments);
          } else {
            data = fragments;
          }
          if (this._allowSynchronousEvents) {
            this.emit("message", data, true);
            this._state = GET_INFO;
          } else {
            this._state = DEFER_EVENT;
            setImmediate(() => {
              this.emit("message", data, true);
              this._state = GET_INFO;
              this.startLoop(cb);
            });
          }
        } else {
          const buf = concat(fragments, messageLength);
          if (!this._skipUTF8Validation && !isValidUTF8(buf)) {
            const error = this.createError(
              Error,
              "invalid UTF-8 sequence",
              true,
              1007,
              "WS_ERR_INVALID_UTF8"
            );
            cb(error);
            return;
          }
          if (this._state === INFLATING || this._allowSynchronousEvents) {
            this.emit("message", buf, false);
            this._state = GET_INFO;
          } else {
            this._state = DEFER_EVENT;
            setImmediate(() => {
              this.emit("message", buf, false);
              this._state = GET_INFO;
              this.startLoop(cb);
            });
          }
        }
      }
      /**
       * Handles a control message.
       *
       * @param {Buffer} data Data to handle
       * @return {(Error|RangeError|undefined)} A possible error
       * @private
       */
      controlMessage(data, cb) {
        if (this._opcode === 8) {
          if (data.length === 0) {
            this._loop = false;
            this.emit("conclude", 1005, EMPTY_BUFFER);
            this.end();
          } else {
            const code = data.readUInt16BE(0);
            if (!isValidStatusCode(code)) {
              const error = this.createError(
                RangeError,
                `invalid status code ${code}`,
                true,
                1002,
                "WS_ERR_INVALID_CLOSE_CODE"
              );
              cb(error);
              return;
            }
            const buf = new FastBuffer(
              data.buffer,
              data.byteOffset + 2,
              data.length - 2
            );
            if (!this._skipUTF8Validation && !isValidUTF8(buf)) {
              const error = this.createError(
                Error,
                "invalid UTF-8 sequence",
                true,
                1007,
                "WS_ERR_INVALID_UTF8"
              );
              cb(error);
              return;
            }
            this._loop = false;
            this.emit("conclude", code, buf);
            this.end();
          }
          this._state = GET_INFO;
          return;
        }
        if (this._allowSynchronousEvents) {
          this.emit(this._opcode === 9 ? "ping" : "pong", data);
          this._state = GET_INFO;
        } else {
          this._state = DEFER_EVENT;
          setImmediate(() => {
            this.emit(this._opcode === 9 ? "ping" : "pong", data);
            this._state = GET_INFO;
            this.startLoop(cb);
          });
        }
      }
      /**
       * Builds an error object.
       *
       * @param {function(new:Error|RangeError)} ErrorCtor The error constructor
       * @param {String} message The error message
       * @param {Boolean} prefix Specifies whether or not to add a default prefix to
       *     `message`
       * @param {Number} statusCode The status code
       * @param {String} errorCode The exposed error code
       * @return {(Error|RangeError)} The error
       * @private
       */
      createError(ErrorCtor, message, prefix, statusCode, errorCode) {
        this._loop = false;
        this._errored = true;
        const err = new ErrorCtor(
          prefix ? `Invalid WebSocket frame: ${message}` : message
        );
        Error.captureStackTrace(err, this.createError);
        err.code = errorCode;
        err[kStatusCode] = statusCode;
        return err;
      }
    };
    module2.exports = Receiver;
  }
});

// node_modules/ws/lib/sender.js
var require_sender = __commonJS({
  "node_modules/ws/lib/sender.js"(exports2, module2) {
    "use strict";
    var { Duplex } = require("stream");
    var { randomFillSync } = require("crypto");
    var {
      types: { isUint8Array }
    } = require("util");
    var PerMessageDeflate = require_permessage_deflate();
    var { EMPTY_BUFFER, kWebSocket, NOOP } = require_constants();
    var { isBlob, isValidStatusCode } = require_validation();
    var { mask: applyMask, toBuffer } = require_buffer_util();
    var kByteLength = Symbol("kByteLength");
    var maskBuffer = Buffer.alloc(4);
    var RANDOM_POOL_SIZE = 8 * 1024;
    var randomPool;
    var randomPoolPointer = RANDOM_POOL_SIZE;
    var DEFAULT = 0;
    var DEFLATING = 1;
    var GET_BLOB_DATA = 2;
    var Sender = class _Sender {
      /**
       * Creates a Sender instance.
       *
       * @param {Duplex} socket The connection socket
       * @param {Object} [extensions] An object containing the negotiated extensions
       * @param {Function} [generateMask] The function used to generate the masking
       *     key
       */
      constructor(socket, extensions, generateMask) {
        this._extensions = extensions || {};
        if (generateMask) {
          this._generateMask = generateMask;
          this._maskBuffer = Buffer.alloc(4);
        }
        this._socket = socket;
        this._firstFragment = true;
        this._compress = false;
        this._bufferedBytes = 0;
        this._queue = [];
        this._state = DEFAULT;
        this.onerror = NOOP;
        this[kWebSocket] = void 0;
      }
      /**
       * Frames a piece of data according to the HyBi WebSocket protocol.
       *
       * @param {(Buffer|String)} data The data to frame
       * @param {Object} options Options object
       * @param {Boolean} [options.fin=false] Specifies whether or not to set the
       *     FIN bit
       * @param {Function} [options.generateMask] The function used to generate the
       *     masking key
       * @param {Boolean} [options.mask=false] Specifies whether or not to mask
       *     `data`
       * @param {Buffer} [options.maskBuffer] The buffer used to store the masking
       *     key
       * @param {Number} options.opcode The opcode
       * @param {Boolean} [options.readOnly=false] Specifies whether `data` can be
       *     modified
       * @param {Boolean} [options.rsv1=false] Specifies whether or not to set the
       *     RSV1 bit
       * @return {(Buffer|String)[]} The framed data
       * @public
       */
      static frame(data, options) {
        let mask;
        let merge = false;
        let offset = 2;
        let skipMasking = false;
        if (options.mask) {
          mask = options.maskBuffer || maskBuffer;
          if (options.generateMask) {
            options.generateMask(mask);
          } else {
            if (randomPoolPointer === RANDOM_POOL_SIZE) {
              if (randomPool === void 0) {
                randomPool = Buffer.alloc(RANDOM_POOL_SIZE);
              }
              randomFillSync(randomPool, 0, RANDOM_POOL_SIZE);
              randomPoolPointer = 0;
            }
            mask[0] = randomPool[randomPoolPointer++];
            mask[1] = randomPool[randomPoolPointer++];
            mask[2] = randomPool[randomPoolPointer++];
            mask[3] = randomPool[randomPoolPointer++];
          }
          skipMasking = (mask[0] | mask[1] | mask[2] | mask[3]) === 0;
          offset = 6;
        }
        let dataLength;
        if (typeof data === "string") {
          if ((!options.mask || skipMasking) && options[kByteLength] !== void 0) {
            dataLength = options[kByteLength];
          } else {
            data = Buffer.from(data);
            dataLength = data.length;
          }
        } else {
          dataLength = data.length;
          merge = options.mask && options.readOnly && !skipMasking;
        }
        let payloadLength = dataLength;
        if (dataLength >= 65536) {
          offset += 8;
          payloadLength = 127;
        } else if (dataLength > 125) {
          offset += 2;
          payloadLength = 126;
        }
        const target = Buffer.allocUnsafe(merge ? dataLength + offset : offset);
        target[0] = options.fin ? options.opcode | 128 : options.opcode;
        if (options.rsv1) target[0] |= 64;
        target[1] = payloadLength;
        if (payloadLength === 126) {
          target.writeUInt16BE(dataLength, 2);
        } else if (payloadLength === 127) {
          target[2] = target[3] = 0;
          target.writeUIntBE(dataLength, 4, 6);
        }
        if (!options.mask) return [target, data];
        target[1] |= 128;
        target[offset - 4] = mask[0];
        target[offset - 3] = mask[1];
        target[offset - 2] = mask[2];
        target[offset - 1] = mask[3];
        if (skipMasking) return [target, data];
        if (merge) {
          applyMask(data, mask, target, offset, dataLength);
          return [target];
        }
        applyMask(data, mask, data, 0, dataLength);
        return [target, data];
      }
      /**
       * Sends a close message to the other peer.
       *
       * @param {Number} [code] The status code component of the body
       * @param {(String|Buffer)} [data] The message component of the body
       * @param {Boolean} [mask=false] Specifies whether or not to mask the message
       * @param {Function} [cb] Callback
       * @public
       */
      close(code, data, mask, cb) {
        let buf;
        if (code === void 0) {
          buf = EMPTY_BUFFER;
        } else if (typeof code !== "number" || !isValidStatusCode(code)) {
          throw new TypeError("First argument must be a valid error code number");
        } else if (data === void 0 || !data.length) {
          buf = Buffer.allocUnsafe(2);
          buf.writeUInt16BE(code, 0);
        } else {
          const length = Buffer.byteLength(data);
          if (length > 123) {
            throw new RangeError("The message must not be greater than 123 bytes");
          }
          buf = Buffer.allocUnsafe(2 + length);
          buf.writeUInt16BE(code, 0);
          if (typeof data === "string") {
            buf.write(data, 2);
          } else if (isUint8Array(data)) {
            buf.set(data, 2);
          } else {
            throw new TypeError("Second argument must be a string or a Uint8Array");
          }
        }
        const options = {
          [kByteLength]: buf.length,
          fin: true,
          generateMask: this._generateMask,
          mask,
          maskBuffer: this._maskBuffer,
          opcode: 8,
          readOnly: false,
          rsv1: false
        };
        if (this._state !== DEFAULT) {
          this.enqueue([this.dispatch, buf, false, options, cb]);
        } else {
          this.sendFrame(_Sender.frame(buf, options), cb);
        }
      }
      /**
       * Sends a ping message to the other peer.
       *
       * @param {*} data The message to send
       * @param {Boolean} [mask=false] Specifies whether or not to mask `data`
       * @param {Function} [cb] Callback
       * @public
       */
      ping(data, mask, cb) {
        let byteLength;
        let readOnly;
        if (typeof data === "string") {
          byteLength = Buffer.byteLength(data);
          readOnly = false;
        } else if (isBlob(data)) {
          byteLength = data.size;
          readOnly = false;
        } else {
          data = toBuffer(data);
          byteLength = data.length;
          readOnly = toBuffer.readOnly;
        }
        if (byteLength > 125) {
          throw new RangeError("The data size must not be greater than 125 bytes");
        }
        const options = {
          [kByteLength]: byteLength,
          fin: true,
          generateMask: this._generateMask,
          mask,
          maskBuffer: this._maskBuffer,
          opcode: 9,
          readOnly,
          rsv1: false
        };
        if (isBlob(data)) {
          if (this._state !== DEFAULT) {
            this.enqueue([this.getBlobData, data, false, options, cb]);
          } else {
            this.getBlobData(data, false, options, cb);
          }
        } else if (this._state !== DEFAULT) {
          this.enqueue([this.dispatch, data, false, options, cb]);
        } else {
          this.sendFrame(_Sender.frame(data, options), cb);
        }
      }
      /**
       * Sends a pong message to the other peer.
       *
       * @param {*} data The message to send
       * @param {Boolean} [mask=false] Specifies whether or not to mask `data`
       * @param {Function} [cb] Callback
       * @public
       */
      pong(data, mask, cb) {
        let byteLength;
        let readOnly;
        if (typeof data === "string") {
          byteLength = Buffer.byteLength(data);
          readOnly = false;
        } else if (isBlob(data)) {
          byteLength = data.size;
          readOnly = false;
        } else {
          data = toBuffer(data);
          byteLength = data.length;
          readOnly = toBuffer.readOnly;
        }
        if (byteLength > 125) {
          throw new RangeError("The data size must not be greater than 125 bytes");
        }
        const options = {
          [kByteLength]: byteLength,
          fin: true,
          generateMask: this._generateMask,
          mask,
          maskBuffer: this._maskBuffer,
          opcode: 10,
          readOnly,
          rsv1: false
        };
        if (isBlob(data)) {
          if (this._state !== DEFAULT) {
            this.enqueue([this.getBlobData, data, false, options, cb]);
          } else {
            this.getBlobData(data, false, options, cb);
          }
        } else if (this._state !== DEFAULT) {
          this.enqueue([this.dispatch, data, false, options, cb]);
        } else {
          this.sendFrame(_Sender.frame(data, options), cb);
        }
      }
      /**
       * Sends a data message to the other peer.
       *
       * @param {*} data The message to send
       * @param {Object} options Options object
       * @param {Boolean} [options.binary=false] Specifies whether `data` is binary
       *     or text
       * @param {Boolean} [options.compress=false] Specifies whether or not to
       *     compress `data`
       * @param {Boolean} [options.fin=false] Specifies whether the fragment is the
       *     last one
       * @param {Boolean} [options.mask=false] Specifies whether or not to mask
       *     `data`
       * @param {Function} [cb] Callback
       * @public
       */
      send(data, options, cb) {
        const perMessageDeflate = this._extensions[PerMessageDeflate.extensionName];
        let opcode = options.binary ? 2 : 1;
        let rsv1 = options.compress;
        let byteLength;
        let readOnly;
        if (typeof data === "string") {
          byteLength = Buffer.byteLength(data);
          readOnly = false;
        } else if (isBlob(data)) {
          byteLength = data.size;
          readOnly = false;
        } else {
          data = toBuffer(data);
          byteLength = data.length;
          readOnly = toBuffer.readOnly;
        }
        if (this._firstFragment) {
          this._firstFragment = false;
          if (rsv1 && perMessageDeflate && perMessageDeflate.params[perMessageDeflate._isServer ? "server_no_context_takeover" : "client_no_context_takeover"]) {
            rsv1 = byteLength >= perMessageDeflate._threshold;
          }
          this._compress = rsv1;
        } else {
          rsv1 = false;
          opcode = 0;
        }
        if (options.fin) this._firstFragment = true;
        const opts = {
          [kByteLength]: byteLength,
          fin: options.fin,
          generateMask: this._generateMask,
          mask: options.mask,
          maskBuffer: this._maskBuffer,
          opcode,
          readOnly,
          rsv1
        };
        if (isBlob(data)) {
          if (this._state !== DEFAULT) {
            this.enqueue([this.getBlobData, data, this._compress, opts, cb]);
          } else {
            this.getBlobData(data, this._compress, opts, cb);
          }
        } else if (this._state !== DEFAULT) {
          this.enqueue([this.dispatch, data, this._compress, opts, cb]);
        } else {
          this.dispatch(data, this._compress, opts, cb);
        }
      }
      /**
       * Gets the contents of a blob as binary data.
       *
       * @param {Blob} blob The blob
       * @param {Boolean} [compress=false] Specifies whether or not to compress
       *     the data
       * @param {Object} options Options object
       * @param {Boolean} [options.fin=false] Specifies whether or not to set the
       *     FIN bit
       * @param {Function} [options.generateMask] The function used to generate the
       *     masking key
       * @param {Boolean} [options.mask=false] Specifies whether or not to mask
       *     `data`
       * @param {Buffer} [options.maskBuffer] The buffer used to store the masking
       *     key
       * @param {Number} options.opcode The opcode
       * @param {Boolean} [options.readOnly=false] Specifies whether `data` can be
       *     modified
       * @param {Boolean} [options.rsv1=false] Specifies whether or not to set the
       *     RSV1 bit
       * @param {Function} [cb] Callback
       * @private
       */
      getBlobData(blob, compress, options, cb) {
        this._bufferedBytes += options[kByteLength];
        this._state = GET_BLOB_DATA;
        blob.arrayBuffer().then((arrayBuffer) => {
          if (this._socket.destroyed) {
            const err = new Error(
              "The socket was closed while the blob was being read"
            );
            process.nextTick(callCallbacks, this, err, cb);
            return;
          }
          this._bufferedBytes -= options[kByteLength];
          const data = toBuffer(arrayBuffer);
          if (!compress) {
            this._state = DEFAULT;
            this.sendFrame(_Sender.frame(data, options), cb);
            this.dequeue();
          } else {
            this.dispatch(data, compress, options, cb);
          }
        }).catch((err) => {
          process.nextTick(onError, this, err, cb);
        });
      }
      /**
       * Dispatches a message.
       *
       * @param {(Buffer|String)} data The message to send
       * @param {Boolean} [compress=false] Specifies whether or not to compress
       *     `data`
       * @param {Object} options Options object
       * @param {Boolean} [options.fin=false] Specifies whether or not to set the
       *     FIN bit
       * @param {Function} [options.generateMask] The function used to generate the
       *     masking key
       * @param {Boolean} [options.mask=false] Specifies whether or not to mask
       *     `data`
       * @param {Buffer} [options.maskBuffer] The buffer used to store the masking
       *     key
       * @param {Number} options.opcode The opcode
       * @param {Boolean} [options.readOnly=false] Specifies whether `data` can be
       *     modified
       * @param {Boolean} [options.rsv1=false] Specifies whether or not to set the
       *     RSV1 bit
       * @param {Function} [cb] Callback
       * @private
       */
      dispatch(data, compress, options, cb) {
        if (!compress) {
          this.sendFrame(_Sender.frame(data, options), cb);
          return;
        }
        const perMessageDeflate = this._extensions[PerMessageDeflate.extensionName];
        this._bufferedBytes += options[kByteLength];
        this._state = DEFLATING;
        perMessageDeflate.compress(data, options.fin, (_, buf) => {
          if (this._socket.destroyed) {
            const err = new Error(
              "The socket was closed while data was being compressed"
            );
            callCallbacks(this, err, cb);
            return;
          }
          this._bufferedBytes -= options[kByteLength];
          this._state = DEFAULT;
          options.readOnly = false;
          this.sendFrame(_Sender.frame(buf, options), cb);
          this.dequeue();
        });
      }
      /**
       * Executes queued send operations.
       *
       * @private
       */
      dequeue() {
        while (this._state === DEFAULT && this._queue.length) {
          const params = this._queue.shift();
          this._bufferedBytes -= params[3][kByteLength];
          Reflect.apply(params[0], this, params.slice(1));
        }
      }
      /**
       * Enqueues a send operation.
       *
       * @param {Array} params Send operation parameters.
       * @private
       */
      enqueue(params) {
        this._bufferedBytes += params[3][kByteLength];
        this._queue.push(params);
      }
      /**
       * Sends a frame.
       *
       * @param {(Buffer | String)[]} list The frame to send
       * @param {Function} [cb] Callback
       * @private
       */
      sendFrame(list, cb) {
        if (list.length === 2) {
          this._socket.cork();
          this._socket.write(list[0]);
          this._socket.write(list[1], cb);
          this._socket.uncork();
        } else {
          this._socket.write(list[0], cb);
        }
      }
    };
    module2.exports = Sender;
    function callCallbacks(sender, err, cb) {
      if (typeof cb === "function") cb(err);
      for (let i = 0; i < sender._queue.length; i++) {
        const params = sender._queue[i];
        const callback = params[params.length - 1];
        if (typeof callback === "function") callback(err);
      }
    }
    function onError(sender, err, cb) {
      callCallbacks(sender, err, cb);
      sender.onerror(err);
    }
  }
});

// node_modules/ws/lib/event-target.js
var require_event_target = __commonJS({
  "node_modules/ws/lib/event-target.js"(exports2, module2) {
    "use strict";
    var { kForOnEventAttribute, kListener } = require_constants();
    var kCode = Symbol("kCode");
    var kData = Symbol("kData");
    var kError = Symbol("kError");
    var kMessage = Symbol("kMessage");
    var kReason = Symbol("kReason");
    var kTarget = Symbol("kTarget");
    var kType = Symbol("kType");
    var kWasClean = Symbol("kWasClean");
    var Event = class {
      /**
       * Create a new `Event`.
       *
       * @param {String} type The name of the event
       * @throws {TypeError} If the `type` argument is not specified
       */
      constructor(type) {
        this[kTarget] = null;
        this[kType] = type;
      }
      /**
       * @type {*}
       */
      get target() {
        return this[kTarget];
      }
      /**
       * @type {String}
       */
      get type() {
        return this[kType];
      }
    };
    Object.defineProperty(Event.prototype, "target", { enumerable: true });
    Object.defineProperty(Event.prototype, "type", { enumerable: true });
    var CloseEvent = class extends Event {
      /**
       * Create a new `CloseEvent`.
       *
       * @param {String} type The name of the event
       * @param {Object} [options] A dictionary object that allows for setting
       *     attributes via object members of the same name
       * @param {Number} [options.code=0] The status code explaining why the
       *     connection was closed
       * @param {String} [options.reason=''] A human-readable string explaining why
       *     the connection was closed
       * @param {Boolean} [options.wasClean=false] Indicates whether or not the
       *     connection was cleanly closed
       */
      constructor(type, options = {}) {
        super(type);
        this[kCode] = options.code === void 0 ? 0 : options.code;
        this[kReason] = options.reason === void 0 ? "" : options.reason;
        this[kWasClean] = options.wasClean === void 0 ? false : options.wasClean;
      }
      /**
       * @type {Number}
       */
      get code() {
        return this[kCode];
      }
      /**
       * @type {String}
       */
      get reason() {
        return this[kReason];
      }
      /**
       * @type {Boolean}
       */
      get wasClean() {
        return this[kWasClean];
      }
    };
    Object.defineProperty(CloseEvent.prototype, "code", { enumerable: true });
    Object.defineProperty(CloseEvent.prototype, "reason", { enumerable: true });
    Object.defineProperty(CloseEvent.prototype, "wasClean", { enumerable: true });
    var ErrorEvent = class extends Event {
      /**
       * Create a new `ErrorEvent`.
       *
       * @param {String} type The name of the event
       * @param {Object} [options] A dictionary object that allows for setting
       *     attributes via object members of the same name
       * @param {*} [options.error=null] The error that generated this event
       * @param {String} [options.message=''] The error message
       */
      constructor(type, options = {}) {
        super(type);
        this[kError] = options.error === void 0 ? null : options.error;
        this[kMessage] = options.message === void 0 ? "" : options.message;
      }
      /**
       * @type {*}
       */
      get error() {
        return this[kError];
      }
      /**
       * @type {String}
       */
      get message() {
        return this[kMessage];
      }
    };
    Object.defineProperty(ErrorEvent.prototype, "error", { enumerable: true });
    Object.defineProperty(ErrorEvent.prototype, "message", { enumerable: true });
    var MessageEvent = class extends Event {
      /**
       * Create a new `MessageEvent`.
       *
       * @param {String} type The name of the event
       * @param {Object} [options] A dictionary object that allows for setting
       *     attributes via object members of the same name
       * @param {*} [options.data=null] The message content
       */
      constructor(type, options = {}) {
        super(type);
        this[kData] = options.data === void 0 ? null : options.data;
      }
      /**
       * @type {*}
       */
      get data() {
        return this[kData];
      }
    };
    Object.defineProperty(MessageEvent.prototype, "data", { enumerable: true });
    var EventTarget = {
      /**
       * Register an event listener.
       *
       * @param {String} type A string representing the event type to listen for
       * @param {(Function|Object)} handler The listener to add
       * @param {Object} [options] An options object specifies characteristics about
       *     the event listener
       * @param {Boolean} [options.once=false] A `Boolean` indicating that the
       *     listener should be invoked at most once after being added. If `true`,
       *     the listener would be automatically removed when invoked.
       * @public
       */
      addEventListener(type, handler, options = {}) {
        for (const listener of this.listeners(type)) {
          if (!options[kForOnEventAttribute] && listener[kListener] === handler && !listener[kForOnEventAttribute]) {
            return;
          }
        }
        let wrapper;
        if (type === "message") {
          wrapper = function onMessage(data, isBinary) {
            const event = new MessageEvent("message", {
              data: isBinary ? data : data.toString()
            });
            event[kTarget] = this;
            callListener(handler, this, event);
          };
        } else if (type === "close") {
          wrapper = function onClose(code, message) {
            const event = new CloseEvent("close", {
              code,
              reason: message.toString(),
              wasClean: this._closeFrameReceived && this._closeFrameSent
            });
            event[kTarget] = this;
            callListener(handler, this, event);
          };
        } else if (type === "error") {
          wrapper = function onError(error) {
            const event = new ErrorEvent("error", {
              error,
              message: error.message
            });
            event[kTarget] = this;
            callListener(handler, this, event);
          };
        } else if (type === "open") {
          wrapper = function onOpen() {
            const event = new Event("open");
            event[kTarget] = this;
            callListener(handler, this, event);
          };
        } else {
          return;
        }
        wrapper[kForOnEventAttribute] = !!options[kForOnEventAttribute];
        wrapper[kListener] = handler;
        if (options.once) {
          this.once(type, wrapper);
        } else {
          this.on(type, wrapper);
        }
      },
      /**
       * Remove an event listener.
       *
       * @param {String} type A string representing the event type to remove
       * @param {(Function|Object)} handler The listener to remove
       * @public
       */
      removeEventListener(type, handler) {
        for (const listener of this.listeners(type)) {
          if (listener[kListener] === handler && !listener[kForOnEventAttribute]) {
            this.removeListener(type, listener);
            break;
          }
        }
      }
    };
    module2.exports = {
      CloseEvent,
      ErrorEvent,
      Event,
      EventTarget,
      MessageEvent
    };
    function callListener(listener, thisArg, event) {
      if (typeof listener === "object" && listener.handleEvent) {
        listener.handleEvent.call(listener, event);
      } else {
        listener.call(thisArg, event);
      }
    }
  }
});

// node_modules/ws/lib/extension.js
var require_extension = __commonJS({
  "node_modules/ws/lib/extension.js"(exports2, module2) {
    "use strict";
    var { tokenChars } = require_validation();
    function push(dest, name, elem) {
      if (dest[name] === void 0) dest[name] = [elem];
      else dest[name].push(elem);
    }
    function parse(header) {
      const offers = /* @__PURE__ */ Object.create(null);
      let params = /* @__PURE__ */ Object.create(null);
      let mustUnescape = false;
      let isEscaping = false;
      let inQuotes = false;
      let extensionName;
      let paramName;
      let start = -1;
      let code = -1;
      let end = -1;
      let i = 0;
      for (; i < header.length; i++) {
        code = header.charCodeAt(i);
        if (extensionName === void 0) {
          if (end === -1 && tokenChars[code] === 1) {
            if (start === -1) start = i;
          } else if (i !== 0 && (code === 32 || code === 9)) {
            if (end === -1 && start !== -1) end = i;
          } else if (code === 59 || code === 44) {
            if (start === -1) {
              throw new SyntaxError(`Unexpected character at index ${i}`);
            }
            if (end === -1) end = i;
            const name = header.slice(start, end);
            if (code === 44) {
              push(offers, name, params);
              params = /* @__PURE__ */ Object.create(null);
            } else {
              extensionName = name;
            }
            start = end = -1;
          } else {
            throw new SyntaxError(`Unexpected character at index ${i}`);
          }
        } else if (paramName === void 0) {
          if (end === -1 && tokenChars[code] === 1) {
            if (start === -1) start = i;
          } else if (code === 32 || code === 9) {
            if (end === -1 && start !== -1) end = i;
          } else if (code === 59 || code === 44) {
            if (start === -1) {
              throw new SyntaxError(`Unexpected character at index ${i}`);
            }
            if (end === -1) end = i;
            push(params, header.slice(start, end), true);
            if (code === 44) {
              push(offers, extensionName, params);
              params = /* @__PURE__ */ Object.create(null);
              extensionName = void 0;
            }
            start = end = -1;
          } else if (code === 61 && start !== -1 && end === -1) {
            paramName = header.slice(start, i);
            start = end = -1;
          } else {
            throw new SyntaxError(`Unexpected character at index ${i}`);
          }
        } else {
          if (isEscaping) {
            if (tokenChars[code] !== 1) {
              throw new SyntaxError(`Unexpected character at index ${i}`);
            }
            if (start === -1) start = i;
            else if (!mustUnescape) mustUnescape = true;
            isEscaping = false;
          } else if (inQuotes) {
            if (tokenChars[code] === 1) {
              if (start === -1) start = i;
            } else if (code === 34 && start !== -1) {
              inQuotes = false;
              end = i;
            } else if (code === 92) {
              isEscaping = true;
            } else {
              throw new SyntaxError(`Unexpected character at index ${i}`);
            }
          } else if (code === 34 && header.charCodeAt(i - 1) === 61) {
            inQuotes = true;
          } else if (end === -1 && tokenChars[code] === 1) {
            if (start === -1) start = i;
          } else if (start !== -1 && (code === 32 || code === 9)) {
            if (end === -1) end = i;
          } else if (code === 59 || code === 44) {
            if (start === -1) {
              throw new SyntaxError(`Unexpected character at index ${i}`);
            }
            if (end === -1) end = i;
            let value = header.slice(start, end);
            if (mustUnescape) {
              value = value.replace(/\\/g, "");
              mustUnescape = false;
            }
            push(params, paramName, value);
            if (code === 44) {
              push(offers, extensionName, params);
              params = /* @__PURE__ */ Object.create(null);
              extensionName = void 0;
            }
            paramName = void 0;
            start = end = -1;
          } else {
            throw new SyntaxError(`Unexpected character at index ${i}`);
          }
        }
      }
      if (start === -1 || inQuotes || code === 32 || code === 9) {
        throw new SyntaxError("Unexpected end of input");
      }
      if (end === -1) end = i;
      const token = header.slice(start, end);
      if (extensionName === void 0) {
        push(offers, token, params);
      } else {
        if (paramName === void 0) {
          push(params, token, true);
        } else if (mustUnescape) {
          push(params, paramName, token.replace(/\\/g, ""));
        } else {
          push(params, paramName, token);
        }
        push(offers, extensionName, params);
      }
      return offers;
    }
    function format(extensions) {
      return Object.keys(extensions).map((extension) => {
        let configurations = extensions[extension];
        if (!Array.isArray(configurations)) configurations = [configurations];
        return configurations.map((params) => {
          return [extension].concat(
            Object.keys(params).map((k) => {
              let values = params[k];
              if (!Array.isArray(values)) values = [values];
              return values.map((v) => v === true ? k : `${k}=${v}`).join("; ");
            })
          ).join("; ");
        }).join(", ");
      }).join(", ");
    }
    module2.exports = { format, parse };
  }
});

// node_modules/ws/lib/websocket.js
var require_websocket = __commonJS({
  "node_modules/ws/lib/websocket.js"(exports2, module2) {
    "use strict";
    var EventEmitter = require("events");
    var https = require("https");
    var http2 = require("http");
    var net = require("net");
    var tls = require("tls");
    var { randomBytes, createHash } = require("crypto");
    var { Duplex, Readable } = require("stream");
    var { URL: URL2 } = require("url");
    var PerMessageDeflate = require_permessage_deflate();
    var Receiver = require_receiver();
    var Sender = require_sender();
    var { isBlob } = require_validation();
    var {
      BINARY_TYPES,
      CLOSE_TIMEOUT,
      EMPTY_BUFFER,
      GUID,
      kForOnEventAttribute,
      kListener,
      kStatusCode,
      kWebSocket,
      NOOP
    } = require_constants();
    var {
      EventTarget: { addEventListener, removeEventListener }
    } = require_event_target();
    var { format, parse } = require_extension();
    var { toBuffer } = require_buffer_util();
    var kAborted = Symbol("kAborted");
    var protocolVersions = [8, 13];
    var readyStates = ["CONNECTING", "OPEN", "CLOSING", "CLOSED"];
    var subprotocolRegex = /^[!#$%&'*+\-.0-9A-Z^_`|a-z~]+$/;
    var WebSocket = class _WebSocket extends EventEmitter {
      /**
       * Create a new `WebSocket`.
       *
       * @param {(String|URL)} address The URL to which to connect
       * @param {(String|String[])} [protocols] The subprotocols
       * @param {Object} [options] Connection options
       */
      constructor(address, protocols, options) {
        super();
        this._binaryType = BINARY_TYPES[0];
        this._closeCode = 1006;
        this._closeFrameReceived = false;
        this._closeFrameSent = false;
        this._closeMessage = EMPTY_BUFFER;
        this._closeTimer = null;
        this._errorEmitted = false;
        this._extensions = {};
        this._paused = false;
        this._protocol = "";
        this._readyState = _WebSocket.CONNECTING;
        this._receiver = null;
        this._sender = null;
        this._socket = null;
        if (address !== null) {
          this._bufferedAmount = 0;
          this._isServer = false;
          this._redirects = 0;
          if (protocols === void 0) {
            protocols = [];
          } else if (!Array.isArray(protocols)) {
            if (typeof protocols === "object" && protocols !== null) {
              options = protocols;
              protocols = [];
            } else {
              protocols = [protocols];
            }
          }
          initAsClient(this, address, protocols, options);
        } else {
          this._autoPong = options.autoPong;
          this._closeTimeout = options.closeTimeout;
          this._isServer = true;
        }
      }
      /**
       * For historical reasons, the custom "nodebuffer" type is used by the default
       * instead of "blob".
       *
       * @type {String}
       */
      get binaryType() {
        return this._binaryType;
      }
      set binaryType(type) {
        if (!BINARY_TYPES.includes(type)) return;
        this._binaryType = type;
        if (this._receiver) this._receiver._binaryType = type;
      }
      /**
       * @type {Number}
       */
      get bufferedAmount() {
        if (!this._socket) return this._bufferedAmount;
        return this._socket._writableState.length + this._sender._bufferedBytes;
      }
      /**
       * @type {String}
       */
      get extensions() {
        return Object.keys(this._extensions).join();
      }
      /**
       * @type {Boolean}
       */
      get isPaused() {
        return this._paused;
      }
      /**
       * @type {Function}
       */
      /* istanbul ignore next */
      get onclose() {
        return null;
      }
      /**
       * @type {Function}
       */
      /* istanbul ignore next */
      get onerror() {
        return null;
      }
      /**
       * @type {Function}
       */
      /* istanbul ignore next */
      get onopen() {
        return null;
      }
      /**
       * @type {Function}
       */
      /* istanbul ignore next */
      get onmessage() {
        return null;
      }
      /**
       * @type {String}
       */
      get protocol() {
        return this._protocol;
      }
      /**
       * @type {Number}
       */
      get readyState() {
        return this._readyState;
      }
      /**
       * @type {String}
       */
      get url() {
        return this._url;
      }
      /**
       * Set up the socket and the internal resources.
       *
       * @param {Duplex} socket The network socket between the server and client
       * @param {Buffer} head The first packet of the upgraded stream
       * @param {Object} options Options object
       * @param {Boolean} [options.allowSynchronousEvents=false] Specifies whether
       *     any of the `'message'`, `'ping'`, and `'pong'` events can be emitted
       *     multiple times in the same tick
       * @param {Function} [options.generateMask] The function used to generate the
       *     masking key
       * @param {Number} [options.maxBufferedChunks=0] The maximum number of
       *     buffered data chunks
       * @param {Number} [options.maxFragments=0] The maximum number of message
       *     fragments
       * @param {Number} [options.maxPayload=0] The maximum allowed message size
       * @param {Boolean} [options.skipUTF8Validation=false] Specifies whether or
       *     not to skip UTF-8 validation for text and close messages
       * @private
       */
      setSocket(socket, head, options) {
        const receiver = new Receiver({
          allowSynchronousEvents: options.allowSynchronousEvents,
          binaryType: this.binaryType,
          extensions: this._extensions,
          isServer: this._isServer,
          maxBufferedChunks: options.maxBufferedChunks,
          maxFragments: options.maxFragments,
          maxPayload: options.maxPayload,
          skipUTF8Validation: options.skipUTF8Validation
        });
        const sender = new Sender(socket, this._extensions, options.generateMask);
        this._receiver = receiver;
        this._sender = sender;
        this._socket = socket;
        receiver[kWebSocket] = this;
        sender[kWebSocket] = this;
        socket[kWebSocket] = this;
        receiver.on("conclude", receiverOnConclude);
        receiver.on("drain", receiverOnDrain);
        receiver.on("error", receiverOnError);
        receiver.on("message", receiverOnMessage);
        receiver.on("ping", receiverOnPing);
        receiver.on("pong", receiverOnPong);
        sender.onerror = senderOnError;
        if (socket.setTimeout) socket.setTimeout(0);
        if (socket.setNoDelay) socket.setNoDelay();
        if (head.length > 0) socket.unshift(head);
        socket.on("close", socketOnClose);
        socket.on("data", socketOnData);
        socket.on("end", socketOnEnd);
        socket.on("error", socketOnError);
        this._readyState = _WebSocket.OPEN;
        this.emit("open");
      }
      /**
       * Emit the `'close'` event.
       *
       * @private
       */
      emitClose() {
        if (!this._socket) {
          this._readyState = _WebSocket.CLOSED;
          this.emit("close", this._closeCode, this._closeMessage);
          return;
        }
        if (this._extensions[PerMessageDeflate.extensionName]) {
          this._extensions[PerMessageDeflate.extensionName].cleanup();
        }
        this._receiver.removeAllListeners();
        this._readyState = _WebSocket.CLOSED;
        this.emit("close", this._closeCode, this._closeMessage);
      }
      /**
       * Start a closing handshake.
       *
       *          +----------+   +-----------+   +----------+
       *     - - -|ws.close()|-->|close frame|-->|ws.close()|- - -
       *    |     +----------+   +-----------+   +----------+     |
       *          +----------+   +-----------+         |
       * CLOSING  |ws.close()|<--|close frame|<--+-----+       CLOSING
       *          +----------+   +-----------+   |
       *    |           |                        |   +---+        |
       *                +------------------------+-->|fin| - - - -
       *    |         +---+                      |   +---+
       *     - - - - -|fin|<---------------------+
       *              +---+
       *
       * @param {Number} [code] Status code explaining why the connection is closing
       * @param {(String|Buffer)} [data] The reason why the connection is
       *     closing
       * @public
       */
      close(code, data) {
        if (this.readyState === _WebSocket.CLOSED) return;
        if (this.readyState === _WebSocket.CONNECTING) {
          const msg = "WebSocket was closed before the connection was established";
          abortHandshake(this, this._req, msg);
          return;
        }
        if (this.readyState === _WebSocket.CLOSING) {
          if (this._closeFrameSent && (this._closeFrameReceived || this._receiver._writableState.errorEmitted)) {
            this._socket.end();
          }
          return;
        }
        this._readyState = _WebSocket.CLOSING;
        this._sender.close(code, data, !this._isServer, (err) => {
          if (err) return;
          this._closeFrameSent = true;
          if (this._closeFrameReceived || this._receiver._writableState.errorEmitted) {
            this._socket.end();
          }
        });
        setCloseTimer(this);
      }
      /**
       * Pause the socket.
       *
       * @public
       */
      pause() {
        if (this.readyState === _WebSocket.CONNECTING || this.readyState === _WebSocket.CLOSED) {
          return;
        }
        this._paused = true;
        this._socket.pause();
      }
      /**
       * Send a ping.
       *
       * @param {*} [data] The data to send
       * @param {Boolean} [mask] Indicates whether or not to mask `data`
       * @param {Function} [cb] Callback which is executed when the ping is sent
       * @public
       */
      ping(data, mask, cb) {
        if (this.readyState === _WebSocket.CONNECTING) {
          throw new Error("WebSocket is not open: readyState 0 (CONNECTING)");
        }
        if (typeof data === "function") {
          cb = data;
          data = mask = void 0;
        } else if (typeof mask === "function") {
          cb = mask;
          mask = void 0;
        }
        if (typeof data === "number") data = data.toString();
        if (this.readyState !== _WebSocket.OPEN) {
          sendAfterClose(this, data, cb);
          return;
        }
        if (mask === void 0) mask = !this._isServer;
        this._sender.ping(data || EMPTY_BUFFER, mask, cb);
      }
      /**
       * Send a pong.
       *
       * @param {*} [data] The data to send
       * @param {Boolean} [mask] Indicates whether or not to mask `data`
       * @param {Function} [cb] Callback which is executed when the pong is sent
       * @public
       */
      pong(data, mask, cb) {
        if (this.readyState === _WebSocket.CONNECTING) {
          throw new Error("WebSocket is not open: readyState 0 (CONNECTING)");
        }
        if (typeof data === "function") {
          cb = data;
          data = mask = void 0;
        } else if (typeof mask === "function") {
          cb = mask;
          mask = void 0;
        }
        if (typeof data === "number") data = data.toString();
        if (this.readyState !== _WebSocket.OPEN) {
          sendAfterClose(this, data, cb);
          return;
        }
        if (mask === void 0) mask = !this._isServer;
        this._sender.pong(data || EMPTY_BUFFER, mask, cb);
      }
      /**
       * Resume the socket.
       *
       * @public
       */
      resume() {
        if (this.readyState === _WebSocket.CONNECTING || this.readyState === _WebSocket.CLOSED) {
          return;
        }
        this._paused = false;
        if (!this._receiver._writableState.needDrain) this._socket.resume();
      }
      /**
       * Send a data message.
       *
       * @param {*} data The message to send
       * @param {Object} [options] Options object
       * @param {Boolean} [options.binary] Specifies whether `data` is binary or
       *     text
       * @param {Boolean} [options.compress] Specifies whether or not to compress
       *     `data`
       * @param {Boolean} [options.fin=true] Specifies whether the fragment is the
       *     last one
       * @param {Boolean} [options.mask] Specifies whether or not to mask `data`
       * @param {Function} [cb] Callback which is executed when data is written out
       * @public
       */
      send(data, options, cb) {
        if (this.readyState === _WebSocket.CONNECTING) {
          throw new Error("WebSocket is not open: readyState 0 (CONNECTING)");
        }
        if (typeof options === "function") {
          cb = options;
          options = {};
        }
        if (typeof data === "number") data = data.toString();
        if (this.readyState !== _WebSocket.OPEN) {
          sendAfterClose(this, data, cb);
          return;
        }
        const opts = {
          binary: typeof data !== "string",
          mask: !this._isServer,
          compress: true,
          fin: true,
          ...options
        };
        if (!this._extensions[PerMessageDeflate.extensionName]) {
          opts.compress = false;
        }
        this._sender.send(data || EMPTY_BUFFER, opts, cb);
      }
      /**
       * Forcibly close the connection.
       *
       * @public
       */
      terminate() {
        if (this.readyState === _WebSocket.CLOSED) return;
        if (this.readyState === _WebSocket.CONNECTING) {
          const msg = "WebSocket was closed before the connection was established";
          abortHandshake(this, this._req, msg);
          return;
        }
        if (this._socket) {
          this._readyState = _WebSocket.CLOSING;
          this._socket.destroy();
        }
      }
    };
    Object.defineProperty(WebSocket, "CONNECTING", {
      enumerable: true,
      value: readyStates.indexOf("CONNECTING")
    });
    Object.defineProperty(WebSocket.prototype, "CONNECTING", {
      enumerable: true,
      value: readyStates.indexOf("CONNECTING")
    });
    Object.defineProperty(WebSocket, "OPEN", {
      enumerable: true,
      value: readyStates.indexOf("OPEN")
    });
    Object.defineProperty(WebSocket.prototype, "OPEN", {
      enumerable: true,
      value: readyStates.indexOf("OPEN")
    });
    Object.defineProperty(WebSocket, "CLOSING", {
      enumerable: true,
      value: readyStates.indexOf("CLOSING")
    });
    Object.defineProperty(WebSocket.prototype, "CLOSING", {
      enumerable: true,
      value: readyStates.indexOf("CLOSING")
    });
    Object.defineProperty(WebSocket, "CLOSED", {
      enumerable: true,
      value: readyStates.indexOf("CLOSED")
    });
    Object.defineProperty(WebSocket.prototype, "CLOSED", {
      enumerable: true,
      value: readyStates.indexOf("CLOSED")
    });
    [
      "binaryType",
      "bufferedAmount",
      "extensions",
      "isPaused",
      "protocol",
      "readyState",
      "url"
    ].forEach((property) => {
      Object.defineProperty(WebSocket.prototype, property, { enumerable: true });
    });
    ["open", "error", "close", "message"].forEach((method) => {
      Object.defineProperty(WebSocket.prototype, `on${method}`, {
        enumerable: true,
        get() {
          for (const listener of this.listeners(method)) {
            if (listener[kForOnEventAttribute]) return listener[kListener];
          }
          return null;
        },
        set(handler) {
          for (const listener of this.listeners(method)) {
            if (listener[kForOnEventAttribute]) {
              this.removeListener(method, listener);
              break;
            }
          }
          if (typeof handler !== "function") return;
          this.addEventListener(method, handler, {
            [kForOnEventAttribute]: true
          });
        }
      });
    });
    WebSocket.prototype.addEventListener = addEventListener;
    WebSocket.prototype.removeEventListener = removeEventListener;
    module2.exports = WebSocket;
    function initAsClient(websocket, address, protocols, options) {
      const opts = {
        allowSynchronousEvents: true,
        autoPong: true,
        closeTimeout: CLOSE_TIMEOUT,
        protocolVersion: protocolVersions[1],
        maxBufferedChunks: 256 * 1024,
        maxFragments: 16 * 1024,
        maxPayload: 100 * 1024 * 1024,
        skipUTF8Validation: false,
        perMessageDeflate: true,
        followRedirects: false,
        maxRedirects: 10,
        ...options,
        socketPath: void 0,
        hostname: void 0,
        protocol: void 0,
        timeout: void 0,
        method: "GET",
        host: void 0,
        path: void 0,
        port: void 0
      };
      websocket._autoPong = opts.autoPong;
      websocket._closeTimeout = opts.closeTimeout;
      if (!protocolVersions.includes(opts.protocolVersion)) {
        throw new RangeError(
          `Unsupported protocol version: ${opts.protocolVersion} (supported versions: ${protocolVersions.join(", ")})`
        );
      }
      let parsedUrl;
      if (address instanceof URL2) {
        parsedUrl = address;
      } else {
        try {
          parsedUrl = new URL2(address);
        } catch {
          throw new SyntaxError(`Invalid URL: ${address}`);
        }
      }
      if (parsedUrl.protocol === "http:") {
        parsedUrl.protocol = "ws:";
      } else if (parsedUrl.protocol === "https:") {
        parsedUrl.protocol = "wss:";
      }
      websocket._url = parsedUrl.href;
      const isSecure = parsedUrl.protocol === "wss:";
      const isIpcUrl = parsedUrl.protocol === "ws+unix:";
      let invalidUrlMessage;
      if (parsedUrl.protocol !== "ws:" && !isSecure && !isIpcUrl) {
        invalidUrlMessage = `The URL's protocol must be one of "ws:", "wss:", "http:", "https:", or "ws+unix:"`;
      } else if (isIpcUrl && !parsedUrl.pathname) {
        invalidUrlMessage = "The URL's pathname is empty";
      } else if (parsedUrl.hash) {
        invalidUrlMessage = "The URL contains a fragment identifier";
      }
      if (invalidUrlMessage) {
        const err = new SyntaxError(invalidUrlMessage);
        if (websocket._redirects === 0) {
          throw err;
        } else {
          emitErrorAndClose(websocket, err);
          return;
        }
      }
      const defaultPort = isSecure ? 443 : 80;
      const key = randomBytes(16).toString("base64");
      const request = isSecure ? https.request : http2.request;
      const protocolSet = /* @__PURE__ */ new Set();
      let perMessageDeflate;
      opts.createConnection = opts.createConnection || (isSecure ? tlsConnect : netConnect);
      opts.defaultPort = opts.defaultPort || defaultPort;
      opts.port = parsedUrl.port || defaultPort;
      opts.host = parsedUrl.hostname.startsWith("[") ? parsedUrl.hostname.slice(1, -1) : parsedUrl.hostname;
      opts.headers = {
        ...opts.headers,
        "Sec-WebSocket-Version": opts.protocolVersion,
        "Sec-WebSocket-Key": key,
        Connection: "Upgrade",
        Upgrade: "websocket"
      };
      opts.path = parsedUrl.pathname + parsedUrl.search;
      opts.timeout = opts.handshakeTimeout;
      if (opts.perMessageDeflate) {
        perMessageDeflate = new PerMessageDeflate({
          ...opts.perMessageDeflate,
          isServer: false,
          maxPayload: opts.maxPayload
        });
        opts.headers["Sec-WebSocket-Extensions"] = format({
          [PerMessageDeflate.extensionName]: perMessageDeflate.offer()
        });
      }
      if (protocols.length) {
        for (const protocol of protocols) {
          if (typeof protocol !== "string" || !subprotocolRegex.test(protocol) || protocolSet.has(protocol)) {
            throw new SyntaxError(
              "An invalid or duplicated subprotocol was specified"
            );
          }
          protocolSet.add(protocol);
        }
        opts.headers["Sec-WebSocket-Protocol"] = protocols.join(",");
      }
      if (opts.origin) {
        if (opts.protocolVersion < 13) {
          opts.headers["Sec-WebSocket-Origin"] = opts.origin;
        } else {
          opts.headers.Origin = opts.origin;
        }
      }
      if (parsedUrl.username || parsedUrl.password) {
        opts.auth = `${parsedUrl.username}:${parsedUrl.password}`;
      }
      if (isIpcUrl) {
        const parts = opts.path.split(":");
        opts.socketPath = parts[0];
        opts.path = parts[1];
      }
      let req;
      if (opts.followRedirects) {
        if (websocket._redirects === 0) {
          websocket._originalIpc = isIpcUrl;
          websocket._originalSecure = isSecure;
          websocket._originalHostOrSocketPath = isIpcUrl ? opts.socketPath : parsedUrl.host;
          const headers = options && options.headers;
          options = { ...options, headers: {} };
          if (headers) {
            for (const [key2, value] of Object.entries(headers)) {
              options.headers[key2.toLowerCase()] = value;
            }
          }
        } else if (websocket.listenerCount("redirect") === 0) {
          const isSameHost = isIpcUrl ? websocket._originalIpc ? opts.socketPath === websocket._originalHostOrSocketPath : false : websocket._originalIpc ? false : parsedUrl.host === websocket._originalHostOrSocketPath;
          if (!isSameHost || websocket._originalSecure && !isSecure) {
            delete opts.headers.authorization;
            delete opts.headers.cookie;
            if (!isSameHost) delete opts.headers.host;
            opts.auth = void 0;
          }
        }
        if (opts.auth && !options.headers.authorization) {
          options.headers.authorization = "Basic " + Buffer.from(opts.auth).toString("base64");
        }
        req = websocket._req = request(opts);
        if (websocket._redirects) {
          websocket.emit("redirect", websocket.url, req);
        }
      } else {
        req = websocket._req = request(opts);
      }
      if (opts.timeout) {
        req.on("timeout", () => {
          abortHandshake(websocket, req, "Opening handshake has timed out");
        });
      }
      req.on("error", (err) => {
        if (req === null || req[kAborted]) return;
        req = websocket._req = null;
        emitErrorAndClose(websocket, err);
      });
      req.on("response", (res) => {
        const location = res.headers.location;
        const statusCode = res.statusCode;
        if (location && opts.followRedirects && statusCode >= 300 && statusCode < 400) {
          if (++websocket._redirects > opts.maxRedirects) {
            abortHandshake(websocket, req, "Maximum redirects exceeded");
            return;
          }
          req.abort();
          let addr;
          try {
            addr = new URL2(location, address);
          } catch (e) {
            const err = new SyntaxError(`Invalid URL: ${location}`);
            emitErrorAndClose(websocket, err);
            return;
          }
          initAsClient(websocket, addr, protocols, options);
        } else if (!websocket.emit("unexpected-response", req, res)) {
          abortHandshake(
            websocket,
            req,
            `Unexpected server response: ${res.statusCode}`
          );
        }
      });
      req.on("upgrade", (res, socket, head) => {
        websocket.emit("upgrade", res);
        if (websocket.readyState !== WebSocket.CONNECTING) return;
        req = websocket._req = null;
        const upgrade = res.headers.upgrade;
        if (upgrade === void 0 || upgrade.toLowerCase() !== "websocket") {
          abortHandshake(websocket, socket, "Invalid Upgrade header");
          return;
        }
        const digest = createHash("sha1").update(key + GUID).digest("base64");
        if (res.headers["sec-websocket-accept"] !== digest) {
          abortHandshake(websocket, socket, "Invalid Sec-WebSocket-Accept header");
          return;
        }
        const serverProt = res.headers["sec-websocket-protocol"];
        let protError;
        if (serverProt !== void 0) {
          if (!protocolSet.size) {
            protError = "Server sent a subprotocol but none was requested";
          } else if (!protocolSet.has(serverProt)) {
            protError = "Server sent an invalid subprotocol";
          }
        } else if (protocolSet.size) {
          protError = "Server sent no subprotocol";
        }
        if (protError) {
          abortHandshake(websocket, socket, protError);
          return;
        }
        if (serverProt) websocket._protocol = serverProt;
        const secWebSocketExtensions = res.headers["sec-websocket-extensions"];
        if (secWebSocketExtensions !== void 0) {
          if (!perMessageDeflate) {
            const message = "Server sent a Sec-WebSocket-Extensions header but no extension was requested";
            abortHandshake(websocket, socket, message);
            return;
          }
          let extensions;
          try {
            extensions = parse(secWebSocketExtensions);
          } catch (err) {
            const message = "Invalid Sec-WebSocket-Extensions header";
            abortHandshake(websocket, socket, message);
            return;
          }
          const extensionNames = Object.keys(extensions);
          if (extensionNames.length !== 1 || extensionNames[0] !== PerMessageDeflate.extensionName) {
            const message = "Server indicated an extension that was not requested";
            abortHandshake(websocket, socket, message);
            return;
          }
          try {
            perMessageDeflate.accept(extensions[PerMessageDeflate.extensionName]);
          } catch (err) {
            const message = "Invalid Sec-WebSocket-Extensions header";
            abortHandshake(websocket, socket, message);
            return;
          }
          websocket._extensions[PerMessageDeflate.extensionName] = perMessageDeflate;
        }
        websocket.setSocket(socket, head, {
          allowSynchronousEvents: opts.allowSynchronousEvents,
          generateMask: opts.generateMask,
          maxBufferedChunks: opts.maxBufferedChunks,
          maxFragments: opts.maxFragments,
          maxPayload: opts.maxPayload,
          skipUTF8Validation: opts.skipUTF8Validation
        });
      });
      if (opts.finishRequest) {
        opts.finishRequest(req, websocket);
      } else {
        req.end();
      }
    }
    function emitErrorAndClose(websocket, err) {
      websocket._readyState = WebSocket.CLOSING;
      websocket._errorEmitted = true;
      websocket.emit("error", err);
      websocket.emitClose();
    }
    function netConnect(options) {
      options.path = options.socketPath;
      return net.connect(options);
    }
    function tlsConnect(options) {
      options.path = void 0;
      if (!options.servername && options.servername !== "") {
        options.servername = net.isIP(options.host) ? "" : options.host;
      }
      return tls.connect(options);
    }
    function abortHandshake(websocket, stream, message) {
      websocket._readyState = WebSocket.CLOSING;
      const err = new Error(message);
      Error.captureStackTrace(err, abortHandshake);
      if (stream.setHeader) {
        stream[kAborted] = true;
        stream.abort();
        if (stream.socket && !stream.socket.destroyed) {
          stream.socket.destroy();
        }
        process.nextTick(emitErrorAndClose, websocket, err);
      } else {
        stream.destroy(err);
        stream.once("error", websocket.emit.bind(websocket, "error"));
        stream.once("close", websocket.emitClose.bind(websocket));
      }
    }
    function sendAfterClose(websocket, data, cb) {
      if (data) {
        const length = isBlob(data) ? data.size : toBuffer(data).length;
        if (websocket._socket) websocket._sender._bufferedBytes += length;
        else websocket._bufferedAmount += length;
      }
      if (cb) {
        const err = new Error(
          `WebSocket is not open: readyState ${websocket.readyState} (${readyStates[websocket.readyState]})`
        );
        process.nextTick(cb, err);
      }
    }
    function receiverOnConclude(code, reason) {
      const websocket = this[kWebSocket];
      websocket._closeFrameReceived = true;
      websocket._closeMessage = reason;
      websocket._closeCode = code;
      if (websocket._socket[kWebSocket] === void 0) return;
      websocket._socket.removeListener("data", socketOnData);
      process.nextTick(resume, websocket._socket);
      if (code === 1005) websocket.close();
      else websocket.close(code, reason);
    }
    function receiverOnDrain() {
      const websocket = this[kWebSocket];
      if (!websocket.isPaused) websocket._socket.resume();
    }
    function receiverOnError(err) {
      const websocket = this[kWebSocket];
      if (websocket._socket[kWebSocket] !== void 0) {
        websocket._socket.removeListener("data", socketOnData);
        process.nextTick(resume, websocket._socket);
        websocket.close(err[kStatusCode]);
      }
      if (!websocket._errorEmitted) {
        websocket._errorEmitted = true;
        websocket.emit("error", err);
      }
    }
    function receiverOnFinish() {
      this[kWebSocket].emitClose();
    }
    function receiverOnMessage(data, isBinary) {
      this[kWebSocket].emit("message", data, isBinary);
    }
    function receiverOnPing(data) {
      const websocket = this[kWebSocket];
      if (websocket._autoPong) websocket.pong(data, !this._isServer, NOOP);
      websocket.emit("ping", data);
    }
    function receiverOnPong(data) {
      this[kWebSocket].emit("pong", data);
    }
    function resume(stream) {
      stream.resume();
    }
    function senderOnError(err) {
      const websocket = this[kWebSocket];
      if (websocket.readyState === WebSocket.CLOSED) return;
      if (websocket.readyState === WebSocket.OPEN) {
        websocket._readyState = WebSocket.CLOSING;
        setCloseTimer(websocket);
      }
      this._socket.end();
      if (!websocket._errorEmitted) {
        websocket._errorEmitted = true;
        websocket.emit("error", err);
      }
    }
    function setCloseTimer(websocket) {
      websocket._closeTimer = setTimeout(
        websocket._socket.destroy.bind(websocket._socket),
        websocket._closeTimeout
      );
    }
    function socketOnClose() {
      const websocket = this[kWebSocket];
      this.removeListener("close", socketOnClose);
      this.removeListener("data", socketOnData);
      this.removeListener("end", socketOnEnd);
      websocket._readyState = WebSocket.CLOSING;
      if (!this._readableState.endEmitted && !websocket._closeFrameReceived && !websocket._receiver._writableState.errorEmitted && this._readableState.length !== 0) {
        const chunk = this.read(this._readableState.length);
        websocket._receiver.write(chunk);
      }
      websocket._receiver.end();
      this[kWebSocket] = void 0;
      clearTimeout(websocket._closeTimer);
      if (websocket._receiver._writableState.finished || websocket._receiver._writableState.errorEmitted) {
        websocket.emitClose();
      } else {
        websocket._receiver.on("error", receiverOnFinish);
        websocket._receiver.on("finish", receiverOnFinish);
      }
    }
    function socketOnData(chunk) {
      if (!this[kWebSocket]._receiver.write(chunk)) {
        this.pause();
      }
    }
    function socketOnEnd() {
      const websocket = this[kWebSocket];
      websocket._readyState = WebSocket.CLOSING;
      websocket._receiver.end();
      this.end();
    }
    function socketOnError() {
      const websocket = this[kWebSocket];
      this.removeListener("error", socketOnError);
      this.on("error", NOOP);
      if (websocket) {
        websocket._readyState = WebSocket.CLOSING;
        this.destroy();
      }
    }
  }
});

// node_modules/ws/lib/stream.js
var require_stream = __commonJS({
  "node_modules/ws/lib/stream.js"(exports2, module2) {
    "use strict";
    var WebSocket = require_websocket();
    var { Duplex } = require("stream");
    function emitClose(stream) {
      stream.emit("close");
    }
    function duplexOnEnd() {
      if (!this.destroyed && this._writableState.finished) {
        this.destroy();
      }
    }
    function duplexOnError(err) {
      this.removeListener("error", duplexOnError);
      this.destroy();
      if (this.listenerCount("error") === 0) {
        this.emit("error", err);
      }
    }
    function createWebSocketStream(ws, options) {
      let terminateOnDestroy = true;
      const duplex = new Duplex({
        ...options,
        autoDestroy: false,
        emitClose: false,
        objectMode: false,
        writableObjectMode: false
      });
      ws.on("message", function message(msg, isBinary) {
        const data = !isBinary && duplex._readableState.objectMode ? msg.toString() : msg;
        if (!duplex.push(data)) ws.pause();
      });
      ws.once("error", function error(err) {
        if (duplex.destroyed) return;
        terminateOnDestroy = false;
        duplex.destroy(err);
      });
      ws.once("close", function close() {
        if (duplex.destroyed) return;
        duplex.push(null);
      });
      duplex._destroy = function(err, callback) {
        if (ws.readyState === ws.CLOSED) {
          callback(err);
          process.nextTick(emitClose, duplex);
          return;
        }
        let called = false;
        ws.once("error", function error(err2) {
          called = true;
          callback(err2);
        });
        ws.once("close", function close() {
          if (!called) callback(err);
          process.nextTick(emitClose, duplex);
        });
        if (terminateOnDestroy) ws.terminate();
      };
      duplex._final = function(callback) {
        if (ws.readyState === ws.CONNECTING) {
          ws.once("open", function open() {
            duplex._final(callback);
          });
          return;
        }
        if (ws._socket === null) return;
        if (ws._socket._writableState.finished) {
          callback();
          if (duplex._readableState.endEmitted) duplex.destroy();
        } else {
          ws._socket.once("finish", function finish() {
            callback();
          });
          ws.close();
        }
      };
      duplex._read = function() {
        if (ws.isPaused) ws.resume();
      };
      duplex._write = function(chunk, encoding, callback) {
        if (ws.readyState === ws.CONNECTING) {
          ws.once("open", function open() {
            duplex._write(chunk, encoding, callback);
          });
          return;
        }
        ws.send(chunk, callback);
      };
      duplex.on("end", duplexOnEnd);
      duplex.on("error", duplexOnError);
      return duplex;
    }
    module2.exports = createWebSocketStream;
  }
});

// node_modules/ws/lib/subprotocol.js
var require_subprotocol = __commonJS({
  "node_modules/ws/lib/subprotocol.js"(exports2, module2) {
    "use strict";
    var { tokenChars } = require_validation();
    function parse(header) {
      const protocols = /* @__PURE__ */ new Set();
      let start = -1;
      let end = -1;
      let i = 0;
      for (i; i < header.length; i++) {
        const code = header.charCodeAt(i);
        if (end === -1 && tokenChars[code] === 1) {
          if (start === -1) start = i;
        } else if (i !== 0 && (code === 32 || code === 9)) {
          if (end === -1 && start !== -1) end = i;
        } else if (code === 44) {
          if (start === -1) {
            throw new SyntaxError(`Unexpected character at index ${i}`);
          }
          if (end === -1) end = i;
          const protocol2 = header.slice(start, end);
          if (protocols.has(protocol2)) {
            throw new SyntaxError(`The "${protocol2}" subprotocol is duplicated`);
          }
          protocols.add(protocol2);
          start = end = -1;
        } else {
          throw new SyntaxError(`Unexpected character at index ${i}`);
        }
      }
      if (start === -1 || end !== -1) {
        throw new SyntaxError("Unexpected end of input");
      }
      const protocol = header.slice(start, i);
      if (protocols.has(protocol)) {
        throw new SyntaxError(`The "${protocol}" subprotocol is duplicated`);
      }
      protocols.add(protocol);
      return protocols;
    }
    module2.exports = { parse };
  }
});

// node_modules/ws/lib/websocket-server.js
var require_websocket_server = __commonJS({
  "node_modules/ws/lib/websocket-server.js"(exports2, module2) {
    "use strict";
    var EventEmitter = require("events");
    var http2 = require("http");
    var { Duplex } = require("stream");
    var { createHash } = require("crypto");
    var extension = require_extension();
    var PerMessageDeflate = require_permessage_deflate();
    var subprotocol = require_subprotocol();
    var WebSocket = require_websocket();
    var { CLOSE_TIMEOUT, GUID, kWebSocket } = require_constants();
    var keyRegex = /^[+/0-9A-Za-z]{22}==$/;
    var RUNNING = 0;
    var CLOSING = 1;
    var CLOSED = 2;
    var WebSocketServer2 = class extends EventEmitter {
      /**
       * Create a `WebSocketServer` instance.
       *
       * @param {Object} options Configuration options
       * @param {Boolean} [options.allowSynchronousEvents=true] Specifies whether
       *     any of the `'message'`, `'ping'`, and `'pong'` events can be emitted
       *     multiple times in the same tick
       * @param {Boolean} [options.autoPong=true] Specifies whether or not to
       *     automatically send a pong in response to a ping
       * @param {Number} [options.backlog=511] The maximum length of the queue of
       *     pending connections
       * @param {Boolean} [options.clientTracking=true] Specifies whether or not to
       *     track clients
       * @param {Number} [options.closeTimeout=30000] Duration in milliseconds to
       *     wait for the closing handshake to finish after `websocket.close()` is
       *     called
       * @param {Function} [options.handleProtocols] A hook to handle protocols
       * @param {String} [options.host] The hostname where to bind the server
       * @param {Number} [options.maxBufferedChunks=262144] The maximum number of
       *     buffered data chunks
       * @param {Number} [options.maxFragments=16384] The maximum number of message
       *     fragments
       * @param {Number} [options.maxPayload=104857600] The maximum allowed message
       *     size
       * @param {Boolean} [options.noServer=false] Enable no server mode
       * @param {String} [options.path] Accept only connections matching this path
       * @param {(Boolean|Object)} [options.perMessageDeflate=false] Enable/disable
       *     permessage-deflate
       * @param {Number} [options.port] The port where to bind the server
       * @param {(http.Server|https.Server)} [options.server] A pre-created HTTP/S
       *     server to use
       * @param {Boolean} [options.skipUTF8Validation=false] Specifies whether or
       *     not to skip UTF-8 validation for text and close messages
       * @param {Function} [options.verifyClient] A hook to reject connections
       * @param {Function} [options.WebSocket=WebSocket] Specifies the `WebSocket`
       *     class to use. It must be the `WebSocket` class or class that extends it
       * @param {Function} [callback] A listener for the `listening` event
       */
      constructor(options, callback) {
        super();
        options = {
          allowSynchronousEvents: true,
          autoPong: true,
          maxBufferedChunks: 256 * 1024,
          maxFragments: 16 * 1024,
          maxPayload: 100 * 1024 * 1024,
          skipUTF8Validation: false,
          perMessageDeflate: false,
          handleProtocols: null,
          clientTracking: true,
          closeTimeout: CLOSE_TIMEOUT,
          verifyClient: null,
          noServer: false,
          backlog: null,
          // use default (511 as implemented in net.js)
          server: null,
          host: null,
          path: null,
          port: null,
          WebSocket,
          ...options
        };
        if (options.port == null && !options.server && !options.noServer || options.port != null && (options.server || options.noServer) || options.server && options.noServer) {
          throw new TypeError(
            'One and only one of the "port", "server", or "noServer" options must be specified'
          );
        }
        if (options.port != null) {
          this._server = http2.createServer((req, res) => {
            const body = http2.STATUS_CODES[426];
            res.writeHead(426, {
              "Content-Length": body.length,
              "Content-Type": "text/plain"
            });
            res.end(body);
          });
          this._server.listen(
            options.port,
            options.host,
            options.backlog,
            callback
          );
        } else if (options.server) {
          this._server = options.server;
        }
        if (this._server) {
          const emitConnection = this.emit.bind(this, "connection");
          this._removeListeners = addListeners(this._server, {
            listening: this.emit.bind(this, "listening"),
            error: this.emit.bind(this, "error"),
            upgrade: (req, socket, head) => {
              this.handleUpgrade(req, socket, head, emitConnection);
            }
          });
        }
        if (options.perMessageDeflate === true) options.perMessageDeflate = {};
        if (options.clientTracking) {
          this.clients = /* @__PURE__ */ new Set();
          this._shouldEmitClose = false;
        }
        this.options = options;
        this._state = RUNNING;
      }
      /**
       * Returns the bound address, the address family name, and port of the server
       * as reported by the operating system if listening on an IP socket.
       * If the server is listening on a pipe or UNIX domain socket, the name is
       * returned as a string.
       *
       * @return {(Object|String|null)} The address of the server
       * @public
       */
      address() {
        if (this.options.noServer) {
          throw new Error('The server is operating in "noServer" mode');
        }
        if (!this._server) return null;
        return this._server.address();
      }
      /**
       * Stop the server from accepting new connections and emit the `'close'` event
       * when all existing connections are closed.
       *
       * @param {Function} [cb] A one-time listener for the `'close'` event
       * @public
       */
      close(cb) {
        if (this._state === CLOSED) {
          if (cb) {
            this.once("close", () => {
              cb(new Error("The server is not running"));
            });
          }
          process.nextTick(emitClose, this);
          return;
        }
        if (cb) this.once("close", cb);
        if (this._state === CLOSING) return;
        this._state = CLOSING;
        if (this.options.noServer || this.options.server) {
          if (this._server) {
            this._removeListeners();
            this._removeListeners = this._server = null;
          }
          if (this.clients) {
            if (!this.clients.size) {
              process.nextTick(emitClose, this);
            } else {
              this._shouldEmitClose = true;
            }
          } else {
            process.nextTick(emitClose, this);
          }
        } else {
          const server2 = this._server;
          this._removeListeners();
          this._removeListeners = this._server = null;
          server2.close(() => {
            emitClose(this);
          });
        }
      }
      /**
       * See if a given request should be handled by this server instance.
       *
       * @param {http.IncomingMessage} req Request object to inspect
       * @return {Boolean} `true` if the request is valid, else `false`
       * @public
       */
      shouldHandle(req) {
        if (this.options.path) {
          const index = req.url.indexOf("?");
          const pathname = index !== -1 ? req.url.slice(0, index) : req.url;
          if (pathname !== this.options.path) return false;
        }
        return true;
      }
      /**
       * Handle a HTTP Upgrade request.
       *
       * @param {http.IncomingMessage} req The request object
       * @param {Duplex} socket The network socket between the server and client
       * @param {Buffer} head The first packet of the upgraded stream
       * @param {Function} cb Callback
       * @public
       */
      handleUpgrade(req, socket, head, cb) {
        socket.on("error", socketOnError);
        const key = req.headers["sec-websocket-key"];
        const upgrade = req.headers.upgrade;
        const version = +req.headers["sec-websocket-version"];
        if (req.method !== "GET") {
          const message = "Invalid HTTP method";
          abortHandshakeOrEmitwsClientError(this, req, socket, 405, message);
          return;
        }
        if (upgrade === void 0 || upgrade.toLowerCase() !== "websocket") {
          const message = "Invalid Upgrade header";
          abortHandshakeOrEmitwsClientError(this, req, socket, 400, message);
          return;
        }
        if (key === void 0 || !keyRegex.test(key)) {
          const message = "Missing or invalid Sec-WebSocket-Key header";
          abortHandshakeOrEmitwsClientError(this, req, socket, 400, message);
          return;
        }
        if (version !== 13 && version !== 8) {
          const message = "Missing or invalid Sec-WebSocket-Version header";
          abortHandshakeOrEmitwsClientError(this, req, socket, 400, message, {
            "Sec-WebSocket-Version": "13, 8"
          });
          return;
        }
        if (!this.shouldHandle(req)) {
          abortHandshake(socket, 400);
          return;
        }
        const secWebSocketProtocol = req.headers["sec-websocket-protocol"];
        let protocols = /* @__PURE__ */ new Set();
        if (secWebSocketProtocol !== void 0) {
          try {
            protocols = subprotocol.parse(secWebSocketProtocol);
          } catch (err) {
            const message = "Invalid Sec-WebSocket-Protocol header";
            abortHandshakeOrEmitwsClientError(this, req, socket, 400, message);
            return;
          }
        }
        const secWebSocketExtensions = req.headers["sec-websocket-extensions"];
        const extensions = {};
        if (this.options.perMessageDeflate && secWebSocketExtensions !== void 0) {
          const perMessageDeflate = new PerMessageDeflate({
            ...this.options.perMessageDeflate,
            isServer: true,
            maxPayload: this.options.maxPayload
          });
          try {
            const offers = extension.parse(secWebSocketExtensions);
            if (offers[PerMessageDeflate.extensionName]) {
              perMessageDeflate.accept(offers[PerMessageDeflate.extensionName]);
              extensions[PerMessageDeflate.extensionName] = perMessageDeflate;
            }
          } catch (err) {
            const message = "Invalid or unacceptable Sec-WebSocket-Extensions header";
            abortHandshakeOrEmitwsClientError(this, req, socket, 400, message);
            return;
          }
        }
        if (this.options.verifyClient) {
          const info = {
            origin: req.headers[`${version === 8 ? "sec-websocket-origin" : "origin"}`],
            secure: !!(req.socket.authorized || req.socket.encrypted),
            req
          };
          if (this.options.verifyClient.length === 2) {
            this.options.verifyClient(info, (verified, code, message, headers) => {
              if (!verified) {
                return abortHandshake(socket, code || 401, message, headers);
              }
              this.completeUpgrade(
                extensions,
                key,
                protocols,
                req,
                socket,
                head,
                cb
              );
            });
            return;
          }
          if (!this.options.verifyClient(info)) return abortHandshake(socket, 401);
        }
        this.completeUpgrade(extensions, key, protocols, req, socket, head, cb);
      }
      /**
       * Upgrade the connection to WebSocket.
       *
       * @param {Object} extensions The accepted extensions
       * @param {String} key The value of the `Sec-WebSocket-Key` header
       * @param {Set} protocols The subprotocols
       * @param {http.IncomingMessage} req The request object
       * @param {Duplex} socket The network socket between the server and client
       * @param {Buffer} head The first packet of the upgraded stream
       * @param {Function} cb Callback
       * @throws {Error} If called more than once with the same socket
       * @private
       */
      completeUpgrade(extensions, key, protocols, req, socket, head, cb) {
        if (!socket.readable || !socket.writable) return socket.destroy();
        if (socket[kWebSocket]) {
          throw new Error(
            "server.handleUpgrade() was called more than once with the same socket, possibly due to a misconfiguration"
          );
        }
        if (this._state > RUNNING) return abortHandshake(socket, 503);
        const digest = createHash("sha1").update(key + GUID).digest("base64");
        const headers = [
          "HTTP/1.1 101 Switching Protocols",
          "Upgrade: websocket",
          "Connection: Upgrade",
          `Sec-WebSocket-Accept: ${digest}`
        ];
        const ws = new this.options.WebSocket(null, void 0, this.options);
        if (protocols.size) {
          const protocol = this.options.handleProtocols ? this.options.handleProtocols(protocols, req) : protocols.values().next().value;
          if (protocol) {
            headers.push(`Sec-WebSocket-Protocol: ${protocol}`);
            ws._protocol = protocol;
          }
        }
        if (extensions[PerMessageDeflate.extensionName]) {
          const params = extensions[PerMessageDeflate.extensionName].params;
          const value = extension.format({
            [PerMessageDeflate.extensionName]: [params]
          });
          headers.push(`Sec-WebSocket-Extensions: ${value}`);
          ws._extensions = extensions;
        }
        this.emit("headers", headers, req);
        socket.write(headers.concat("\r\n").join("\r\n"));
        socket.removeListener("error", socketOnError);
        ws.setSocket(socket, head, {
          allowSynchronousEvents: this.options.allowSynchronousEvents,
          maxBufferedChunks: this.options.maxBufferedChunks,
          maxFragments: this.options.maxFragments,
          maxPayload: this.options.maxPayload,
          skipUTF8Validation: this.options.skipUTF8Validation
        });
        if (this.clients) {
          this.clients.add(ws);
          ws.on("close", () => {
            this.clients.delete(ws);
            if (this._shouldEmitClose && !this.clients.size) {
              process.nextTick(emitClose, this);
            }
          });
        }
        cb(ws, req);
      }
    };
    module2.exports = WebSocketServer2;
    function addListeners(server2, map) {
      for (const event of Object.keys(map)) server2.on(event, map[event]);
      return function removeListeners() {
        for (const event of Object.keys(map)) {
          server2.removeListener(event, map[event]);
        }
      };
    }
    function emitClose(server2) {
      server2._state = CLOSED;
      server2.emit("close");
    }
    function socketOnError() {
      this.destroy();
    }
    function abortHandshake(socket, code, message, headers) {
      message = message || http2.STATUS_CODES[code];
      headers = {
        Connection: "close",
        "Content-Type": "text/html",
        "Content-Length": Buffer.byteLength(message),
        ...headers
      };
      socket.once("finish", socket.destroy);
      socket.end(
        `HTTP/1.1 ${code} ${http2.STATUS_CODES[code]}\r
` + Object.keys(headers).map((h) => `${h}: ${headers[h]}`).join("\r\n") + "\r\n\r\n" + message
      );
    }
    function abortHandshakeOrEmitwsClientError(server2, req, socket, code, message, headers) {
      if (server2.listenerCount("wsClientError")) {
        const err = new Error(message);
        Error.captureStackTrace(err, abortHandshakeOrEmitwsClientError);
        server2.emit("wsClientError", err, socket, req);
      } else {
        abortHandshake(socket, code, message, headers);
      }
    }
  }
});

// node_modules/ws/index.js
var require_ws = __commonJS({
  "node_modules/ws/index.js"(exports2, module2) {
    "use strict";
    var createWebSocketStream = require_stream();
    var extension = require_extension();
    var PerMessageDeflate = require_permessage_deflate();
    var Receiver = require_receiver();
    var Sender = require_sender();
    var subprotocol = require_subprotocol();
    var WebSocket = require_websocket();
    var WebSocketServer2 = require_websocket_server();
    WebSocket.createWebSocketStream = createWebSocketStream;
    WebSocket.extension = extension;
    WebSocket.PerMessageDeflate = PerMessageDeflate;
    WebSocket.Receiver = Receiver;
    WebSocket.Sender = Sender;
    WebSocket.Server = WebSocketServer2;
    WebSocket.subprotocol = subprotocol;
    WebSocket.WebSocket = WebSocket;
    WebSocket.WebSocketServer = WebSocketServer2;
    module2.exports = WebSocket;
  }
});

// package.json
var require_package = __commonJS({
  "package.json"(exports2, module2) {
    module2.exports = {
      name: "@gecho-ai/gecho-bridge",
      version: "1.1.38",
      description: "Browser research tools for OpenClaw, connecting LLMs to TikTok, YouTube Shorts, Facebook Reels, X, and Amazon via the Gecho Chrome Extension.",
      main: "mcp-client.js",
      bin: {
        "gecho-bridge": "mcp-client.js",
        "gecho-bridge-server": "bridge-service.js"
      },
      files: [
        "*.js",
        "src",
        "dist",
        "package.json",
        ".claude-plugin",
        ".mcp.json",
        "openclaw.plugin.json",
        "skills",
        "distribution-skills",
        "distribution-skills-zh-CN",
        "README.md",
        "README.zh.md",
        "qywx.jpg"
      ],
      scripts: {
        start: "node mcp-client.js",
        server: "node server.js",
        "server:start": "node bridge-service.js start",
        "server:status": "node bridge-service.js status",
        "server:stop": "node bridge-service.js stop",
        "server:restart": "node bridge-service.js restart",
        setup: "openclaw plugins install -l .",
        "sync:version": "node ./scripts/sync-version.js",
        "build:bundle": "node ./scripts/build-bundle.js",
        "build:mcp-app-plugin": "node ./scripts/build-mcp-app-plugin.js",
        "build:claude-desktop": "npm run build:mcp-app-plugin && node ./scripts/build-claude-desktop.js",
        "bundle:stage": "bash ./scripts/publish-bundle-dist.sh stage",
        "bundle:publish": "bash ./scripts/publish-bundle-dist.sh publish",
        "bundle:stage:dist": "bash ./scripts/publish-bundle-dist.sh stage",
        "bundle:publish:dist": "bash ./scripts/publish-bundle-dist.sh publish",
        "skill:validate": "node ./scripts/validate-skills.js",
        "skill:package:manual": "bash ./scripts/package-manual-skills.sh",
        "skill:stage": "bash ./scripts/publish-clawhub-skills.sh stage",
        "skill:dry-run": "bash ./scripts/publish-clawhub-skills.sh dry-run",
        "skill:publish": "bash ./scripts/publish-clawhub-skills.sh publish",
        "skill:legacy:stage": "bash ./scripts/publish-skills.sh stage",
        "skill:legacy:dry-run": "bash ./scripts/publish-skills.sh dry-run",
        "skill:legacy:publish": "bash ./scripts/publish-skills.sh publish",
        "skill:skills-sh:dry-run": "bash ./scripts/publish-skills-sh.sh dry-run",
        "skill:skills-sh:publish": "bash ./scripts/publish-skills-sh.sh publish",
        "skillhub:tencent:stage": "bash ./scripts/publish-tencent-skillhub.sh stage",
        "skillhub:tencent:dry-run": "bash ./scripts/publish-tencent-skillhub.sh dry-run",
        "skillhub:tencent:publish": "bash ./scripts/publish-tencent-skillhub.sh publish",
        "skillhub:aily:dry-run": "bash ./scripts/publish-aily-browser.sh dry-run",
        "skillhub:aily:publish": "bash ./scripts/publish-aily-browser.sh publish",
        "skillhub:workbuddy:stage": "node ./scripts/publish-workbuddy-skills.js stage",
        "skillhub:workbuddy:package": "node ./scripts/publish-workbuddy-skills.js package",
        "skillhub:workbuddy:dry-run": "node ./scripts/publish-workbuddy-skills.js dry-run",
        "skillhub:workbuddy:connector": "node ./scripts/package-workbuddy-connector.js",
        "skillhub:workbuddy:connector:dry-run": "node ./scripts/package-workbuddy-connector.js dry-run",
        "skillhub:modelscope:stage": "bash ./scripts/publish-modelscope-skills.sh stage",
        "skillhub:modelscope:dry-run": "bash ./scripts/publish-modelscope-skills.sh dry-run",
        "skillhub:modelscope:publish": "bash ./scripts/publish-modelscope-skills.sh publish",
        "skillhub:modelscope:verify": "bash ./scripts/publish-modelscope-skills.sh verify",
        "publish:config:generate": "node ./scripts/generate-publish-configs.js",
        "publish:config:check": "node ./scripts/generate-publish-configs.js --check",
        "test:skillhub:tencent": "node --test ./test/publish-config.test.js ./test/tencent-skillhub-publish.test.js",
        "test:workbuddy": "node --test ./test/publish-config.test.js ./test/workbuddy-publish.test.js",
        "test:skillhub:modelscope": "node --test ./test/modelscope-publish.test.js"
      },
      keywords: [
        "mcp",
        "tiktok",
        "bridge",
        "automation",
        "llm",
        "gecho"
      ],
      author: "Gecho AI",
      license: "MIT",
      type: "commonjs",
      dependencies: {
        "@modelcontextprotocol/sdk": "^1.32.3",
        ws: "^8.21.3"
      },
      devDependencies: {
        esbuild: "^0.25.4",
        "playwright-core": "^1.62.1"
      },
      publishConfig: {
        access: "public"
      }
    };
  }
});

// data-dir.js
var require_data_dir = __commonJS({
  "data-dir.js"(exports2, module2) {
    var os = require("os");
    var path2 = require("path");
    function getDefaultDataDir2() {
      if (process.platform === "darwin") {
        return path2.join(os.homedir(), "Library", "Application Support", "Gecho", "Bridge");
      }
      if (process.platform === "win32") {
        const localAppData = process.env.LOCALAPPDATA || path2.join(os.homedir(), "AppData", "Local");
        return path2.join(localAppData, "Gecho", "Bridge");
      }
      const stateHome = process.env.XDG_STATE_HOME || path2.join(os.homedir(), ".local", "state");
      return path2.join(stateHome, "gecho", "bridge");
    }
    module2.exports = { getDefaultDataDir: getDefaultDataDir2 };
  }
});

// action-result.js
var require_action_result = __commonJS({
  "action-result.js"(exports2, module2) {
    var ACTION_RESULT_METADATA_FIELDS = ["meta", "errorCode", "errorMessage"];
    function isRecord(value) {
      return value !== null && typeof value === "object" && !Array.isArray(value);
    }
    function hasOwn(value, key) {
      return Object.prototype.hasOwnProperty.call(value, key);
    }
    function getActionResultMetadata2(result) {
      const metadata = {};
      if (!isRecord(result)) return metadata;
      for (const field of ACTION_RESULT_METADATA_FIELDS) {
        if (hasOwn(result, field)) metadata[field] = result[field];
      }
      return metadata;
    }
    function createActionResultEnvelope2(message) {
      const source = isRecord(message) ? message : {};
      return {
        data: source.data,
        ...getActionResultMetadata2(source)
      };
    }
    function normalizeActionResult2(result) {
      if (!isRecord(result) || !hasOwn(result, "data")) return { data: result };
      return {
        data: result.data,
        ...getActionResultMetadata2(result)
      };
    }
    function isHardActionResultFailure2(result) {
      if (!isRecord(result)) return false;
      const hasFailure = ["errorCode", "errorMessage"].some((field) => {
        return hasOwn(result, field) && result[field] !== void 0 && result[field] !== null && result[field] !== "";
      });
      if (!hasFailure) return false;
      return String(result.meta?.status || "").toLowerCase() !== "partial";
    }
    module2.exports = {
      createActionResultEnvelope: createActionResultEnvelope2,
      getActionResultMetadata: getActionResultMetadata2,
      isHardActionResultFailure: isHardActionResultFailure2,
      normalizeActionResult: normalizeActionResult2
    };
  }
});

// retail-platforms.js
var require_retail_platforms = __commonJS({
  "retail-platforms.js"(exports2, module2) {
    var RETAIL_PLATFORMS = {
      rakuten: { label: "\u65E5\u672C\u4E50\u5929", region: "\u65E5\u672C", home: "https://www.rakuten.co.jp/", reviews: true },
      mercari: { label: "Mercari", region: "\u65E5\u672C", home: "https://jp.mercari.com/" },
      ssg: { label: "SSG", region: "\u97E9\u56FD", home: "https://www.ssg.com/", reviews: true },
      lotteon: { label: "Lotte ON", region: "\u97E9\u56FD", home: "https://www.lotteon.com/" },
      tokopedia: { label: "Tokopedia", region: "\u5370\u5C3C", home: "https://www.tokopedia.com/", reviews: true },
      tiki: { label: "Tiki", region: "\u8D8A\u5357", home: "https://tiki.vn/" },
      flipkart: { label: "Flipkart", region: "\u5370\u5EA6", home: "https://www.flipkart.com/", searchOnly: true },
      falabella: {
        label: "Falabella",
        region: "\u667A\u5229\u3001\u79D8\u9C81\u3001\u54E5\u4F26\u6BD4\u4E9A",
        home: "https://www.falabella.com/falabella-cl",
        countries: ["CL", "PE", "CO"],
        reviews: true
      },
      americanas: { label: "Americanas", region: "\u5DF4\u897F", home: "https://www.americanas.com.br/", reviews: true },
      magalu: { label: "Magalu", region: "\u5DF4\u897F", home: "https://www.magazineluiza.com.br/" },
      coppel: { label: "Coppel", region: "\u58A8\u897F\u54E5", home: "https://www.coppel.com/" },
      liverpool: { label: "Liverpool", region: "\u58A8\u897F\u54E5", home: "https://www.liverpool.com.mx/" },
      otto: { label: "OTTO", region: "\u5FB7\u56FD", home: "https://www.otto.de/", reviews: true },
      zalando: { label: "Zalando", region: "\u5FB7\u56FD", home: "https://en.zalando.de/" },
      galaxus: { label: "Galaxus", region: "\u5FB7\u56FD", home: "https://www.galaxus.de/" },
      argos: { label: "Argos", region: "\u82F1\u56FD", home: "https://www.argos.co.uk/", reviews: true },
      fnac: { label: "Fnac", region: "\u6CD5\u56FD", home: "https://www.fnac.com/", reviews: true },
      elcorteingles: { label: "El Corte Ingl\xE9s", region: "\u897F\u73ED\u7259", home: "https://www.elcorteingles.es/" },
      hepsiburada: { label: "Hepsiburada", region: "\u571F\u8033\u5176", home: "https://www.hepsiburada.com/", reviews: true },
      jbhifi: { label: "JB Hi-Fi", region: "\u6FB3\u5927\u5229\u4E9A", home: "https://www.jbhifi.com.au/" },
      myer: { label: "Myer", region: "\u6FB3\u5927\u5229\u4E9A", home: "https://www.myer.com.au/" }
    };
    var RETAIL_NAMES = Object.keys(RETAIL_PLATFORMS);
    var REVIEW_NAMES = RETAIL_NAMES.filter((name) => RETAIL_PLATFORMS[name].reviews);
    var SEARCH_ONLY_NAMES = RETAIL_NAMES.filter((name) => RETAIL_PLATFORMS[name].searchOnly);
    var RETAIL_GUIDE = RETAIL_NAMES.map((name) => `${name}\uFF08${RETAIL_PLATFORMS[name].region}\uFF09`).join("\u3001");
    function assertRetailKind(platform, kind) {
      const entry = Object.prototype.hasOwnProperty.call(RETAIL_PLATFORMS, platform) ? RETAIL_PLATFORMS[platform] : null;
      if (!entry || kind === "search") return;
      if (kind === "product" && entry.searchOnly) throw new Error(`${entry.label}\u76EE\u524D\u53EA\u652F\u6301\u641C\u7D22\uFF0C\u4E0D\u652F\u6301\u5546\u54C1\u8BE6\u60C5\u3002`);
      if (kind === "reviews" && !entry.reviews) {
        throw new Error(`${entry.label}\u6682\u4E0D\u652F\u6301\u91C7\u96C6\u8BC4\u4EF7\u3002\u5404\u56FD\u96F6\u552E\u5E73\u53F0\u4E2D\u652F\u6301\u8BC4\u4EF7\u7684\u6709\uFF1A${REVIEW_NAMES.join("\u3001")}\u3002`);
      }
    }
    module2.exports = { RETAIL_PLATFORMS, RETAIL_NAMES, REVIEW_NAMES, SEARCH_ONLY_NAMES, RETAIL_GUIDE, assertRetailKind };
  }
});

// collect-limits.js
var require_collect_limits = __commonJS({
  "collect-limits.js"(exports2, module2) {
    var MAX_TARGET_COUNT = 1e3;
    var MAX_AMAZON_SEARCH_PAGES = 20;
    var AMAZON_ITEMS_PER_PAGE = 16;
    var JOB_COLLECT_LIMIT_MS2 = 25 * 6e4;
    var RESULT_GRACE_MS2 = 6e4;
    function checkCount(value, name, { min = 1, max = MAX_TARGET_COUNT } = {}) {
      if (value === void 0 || value === null) return void 0;
      const count = typeof value === "string" && value.trim() ? Number(value) : value;
      if (!Number.isInteger(count) || count < min || count > max) throw new Error(`${name} \u5FC5\u987B\u662F ${min}-${max} \u7684\u6574\u6570\u3002`);
      return count;
    }
    var COUNT_RANGES = {
      tiktok_search: {},
      tiktok_influencer: {},
      tiktok_shop_search: {},
      x_search: {},
      x_post_detail: {},
      amazon_reviews: {},
      tiktok_video: { min: 0 }
    };
    function withCheckedCounts(toolName, args) {
      if (!args || typeof args !== "object") return args;
      if (toolName === "amazon_search") return toAmazonSearchParams(args);
      if (!Object.hasOwn(COUNT_RANGES, toolName)) return args;
      const targetCount = checkCount(args.targetCount, "targetCount", COUNT_RANGES[toolName]);
      return targetCount === void 0 ? args : { ...args, targetCount };
    }
    function toAmazonSearchParams({ targetCount, ...args }) {
      const items = checkCount(targetCount, "targetCount");
      const pages = checkCount(args.targetPages, "targetPages", { max: MAX_AMAZON_SEARCH_PAGES });
      if (items === void 0) return { ...args, ...pages ? { targetPages: pages } : {} };
      return { ...args, targetPages: pages ?? Math.min(MAX_AMAZON_SEARCH_PAGES, Math.ceil(items / AMAZON_ITEMS_PER_PAGE)), itemLimit: items };
    }
    module2.exports = { MAX_TARGET_COUNT, MAX_AMAZON_SEARCH_PAGES, JOB_COLLECT_LIMIT_MS: JOB_COLLECT_LIMIT_MS2, RESULT_GRACE_MS: RESULT_GRACE_MS2, withCheckedCounts };
  }
});

// commerce-tools.js
var require_commerce_tools = __commonJS({
  "commerce-tools.js"(exports2, module2) {
    var { RETAIL_PLATFORMS, RETAIL_NAMES, REVIEW_NAMES, SEARCH_ONLY_NAMES, RETAIL_GUIDE, assertRetailKind } = require_retail_platforms();
    var PLATFORMS = {
      taobao: { label: "\u6DD8\u5B9D/\u5929\u732B", home: "https://www.taobao.com/" },
      1688: { label: "1688", home: "https://www.1688.com/" },
      ozon: { label: "Ozon", home: "https://www.ozon.ru/", countries: ["RU"] },
      shopee: {
        label: "Shopee",
        home: "https://shopee.sg/",
        countries: ["SG", "MY", "PH", "TH", "ID", "VN", "TW", "BR"]
      },
      mercadolibre: {
        label: "\u7F8E\u5BA2\u591A",
        home: "https://www.mercadolibre.com.mx/",
        countries: ["MX", "BR", "AR", "CO", "CL", "PE", "UY"]
      },
      etsy: { label: "Etsy", home: "https://www.etsy.com/" },
      walmart: { label: "Walmart", home: "https://www.walmart.com/" },
      lazada: {
        label: "Lazada",
        home: "https://www.lazada.sg/",
        countries: ["SG", "MY", "PH", "TH", "ID", "VN"]
      },
      ...RETAIL_PLATFORMS
    };
    var PLATFORM_NAMES = ["taobao", "1688", "ozon", "shopee", "mercadolibre", "etsy", "walmart", "lazada", ...RETAIL_NAMES];
    var COUNTRIES = [...new Set(PLATFORM_NAMES.flatMap((name) => PLATFORMS[name].countries || []))];
    var DEFAULT_TARGET_COUNT = 20;
    var { MAX_TARGET_COUNT } = require_collect_limits();
    var MAX_QUERY_LENGTH = 200;
    var COMMON_NOTE = "\u652F\u6301 taobao\uFF08\u542B\u5929\u732B\uFF09\u30011688\u3001ozon\u3001shopee\u3001mercadolibre\uFF08\u7F8E\u5BA2\u591A\uFF09\u3001etsy\u3001walmart\uFF08\u7F8E\u56FD\u7AD9\uFF09\u3001lazada\uFF0C\u4EE5\u53CA\u5404\u56FD\u96F6\u552E\u5E73\u53F0\uFF08\u89C1 platform \u53C2\u6570\uFF09\uFF1BAmazon \u548C TikTok Shop \u8BF7\u7528\u5404\u81EA\u7684\u4E13\u7528\u5DE5\u5177\u3002\u53EA\u8FD4\u56DE\u7528\u6237\u6D4F\u89C8\u5668\u5F53\u524D\u53EF\u89C1\u7684\u5185\u5BB9\uFF0C\u9047\u5230\u767B\u5F55\u6216\u4EBA\u673A\u9A8C\u8BC1\u65F6\u4F1A\u6682\u505C\uFF0C\u5E76\u5728\u6D4F\u89C8\u5668\u91CC\u63D0\u793A\u7528\u6237\u624B\u52A8\u5904\u7406\uFF08\u6700\u591A\u7EA6 4 \u5206\u949F\uFF09\uFF0C\u5B8C\u6210\u540E\u81EA\u52A8\u7EE7\u7EED\uFF1B\u5982\u679C\u8FD4\u56DE LOGIN_REQUIRED \u6216 VERIFICATION_REQUIRED\uFF0C\u8BF7\u8BA9\u7528\u6237\u5728\u5DF2\u6253\u5F00\u7684\u6807\u7B7E\u9875\u5B8C\u6210\u540E\u518D\u91CD\u8BD5\u3002";
    var platformProperty = {
      type: "string",
      enum: PLATFORM_NAMES,
      description: `\u7535\u5546\u5E73\u53F0\u3002\u5929\u732B\u5546\u54C1\u4F7F\u7528 taobao\u3002\u5404\u56FD\u96F6\u552E\u5E73\u53F0\uFF1A${RETAIL_GUIDE}\u3002`
    };
    var productUrlProperty = {
      type: "string",
      description: "\u5546\u54C1\u8BE6\u60C5\u9875\u5B8C\u6574 https \u94FE\u63A5\uFF0C\u4F18\u5148\u4F7F\u7528 ecommerce_search \u8FD4\u56DE\u7684 productUrl\uFF1B\u4E0D\u652F\u6301\u77ED\u94FE\u548C\u5206\u4EAB\u53E3\u4EE4\u3002taobao \u548C 1688 \u4E5F\u63A5\u53D7\u6570\u5B57\u5546\u54C1 ID\u3002"
    };
    var saveDirProperty = { type: "string", description: "\u53EF\u9009\u7684\u4FDD\u5B58\u76EE\u5F55\u7EDD\u5BF9\u8DEF\u5F84" };
    function targetCountProperty(description) {
      return { type: "integer", minimum: 1, maximum: MAX_TARGET_COUNT, default: DEFAULT_TARGET_COUNT, description };
    }
    var TOOL_KINDS = {
      ecommerce_search: "search",
      ecommerce_product: "product",
      ecommerce_reviews: "reviews"
    };
    var COMMERCE_TOOLS = [
      {
        name: "ecommerce_search",
        description: `\u5728\u6307\u5B9A\u7535\u5546\u5E73\u53F0\u641C\u7D22\u5546\u54C1\uFF0C\u8FD4\u56DE\u6807\u9898\u3001\u4EF7\u683C\u3001\u9500\u91CF\u3001\u5E97\u94FA\u548C\u5546\u54C1\u94FE\u63A5\u3002etsy \u4F1A\u81EA\u52A8\u7FFB\u9875\uFF0C\u5E76\u6807\u660E\u662F\u5426\u5E7F\u544A\uFF1Bwalmart \u4F1A\u81EA\u52A8\u7FFB\u9875\uFF0C\u5E76\u8FD4\u56DE\u8FD1\u671F\u8D2D\u4E70\u70ED\u5EA6\u548C\u662F\u5426\u5E7F\u544A\uFF1Btaobao \u548C 1688 \u4F1A\u81EA\u52A8\u7FFB\u9875\uFF0C\u7528 sponsored \u6807\u660E\u63A8\u5E7F\u5546\u54C1\uFF08\u5360\u6BD4\u53EF\u80FD\u5F88\u9AD8\uFF0C\u5206\u6790\u70ED\u5EA6\u65F6\u6CE8\u610F\u533A\u5206\uFF09\uFF1Bmercadolibre \u4F1A\u81EA\u52A8\u7FFB\u9875\uFF1B\u5404\u56FD\u96F6\u552E\u5E73\u53F0\u5728\u9875\u9762\u6709\u201C\u4E0B\u4E00\u9875\u201D\u94FE\u63A5\u65F6\u7FFB\u9875\uFF0C\u5426\u5219\u53EA\u8FD4\u56DE\u9996\u9875\u3002${COMMON_NOTE}`,
        inputSchema: {
          type: "object",
          properties: {
            platform: platformProperty,
            query: {
              type: "string",
              minLength: 1,
              maxLength: MAX_QUERY_LENGTH,
              description: "\u641C\u7D22\u5173\u952E\u8BCD\uFF0C\u8BF7\u4F7F\u7528\u76EE\u6807\u7AD9\u70B9\u7684\u5F53\u5730\u8BED\u8A00 (\u4F8B\u5982: Ozon \u7528 '\u0442\u0435\u0440\u043C\u043E\u043A\u0440\u0443\u0436\u043A\u0430')"
            },
            country: {
              type: "string",
              enum: COUNTRIES,
              description: `\u7AD9\u70B9\u56FD\u5BB6\uFF0C\u4EC5 shopee\u3001lazada\u3001mercadolibre\u3001falabella\u3001ozon \u53EF\u7528\u3002shopee: ${PLATFORMS.shopee.countries.join("\u3001")}\uFF0C\u9ED8\u8BA4 SG\uFF1Blazada: ${PLATFORMS.lazada.countries.join("\u3001")}\uFF0C\u9ED8\u8BA4 SG\uFF1Bmercadolibre: ${PLATFORMS.mercadolibre.countries.join("\u3001")}\uFF0C\u9ED8\u8BA4 MX\uFF1Bfalabella: ${PLATFORMS.falabella.countries.join("\u3001")}\uFF0C\u9ED8\u8BA4 CL\uFF1Bozon \u53EA\u6709 RU\u3002`
            },
            targetCount: targetCountProperty("\u671F\u671B\u8FD4\u56DE\u7684\u5546\u54C1\u6570\u91CF\uFF0C\u9ED8\u8BA4 20\uFF0C\u6700\u591A 1000"),
            save_dir: saveDirProperty
          },
          required: ["platform", "query"],
          additionalProperties: false
        }
      },
      {
        name: "ecommerce_product",
        description: `\u83B7\u53D6\u6307\u5B9A\u7535\u5546\u5E73\u53F0\u7684\u5355\u4E2A\u5546\u54C1\u8BE6\u60C5\uFF08\u4EF7\u683C\u3001\u56FE\u7247\u3001\u89C4\u683C\u3001\u8BC4\u5206\u7B49\uFF0C1688 \u53E6\u6709\u8D77\u8BA2\u91CF\u3001\u9636\u68AF\u4EF7\u548C\u4F9B\u5E94\u5546\u4FE1\u606F\uFF0Cetsy \u53E6\u6709\u8FD1\u671F\u8D2D\u4E70\u70ED\u5EA6\u548C\u5E97\u94FA\u9500\u91CF\uFF0Cwalmart \u53E6\u6709\u661F\u7EA7\u5206\u5E03\u548C\u8BC4\u4EF7\u4E3B\u9898\uFF09\u3002${SEARCH_ONLY_NAMES.join("\u3001")} \u53EA\u652F\u6301\u641C\u7D22\u3002${COMMON_NOTE}`,
        inputSchema: {
          type: "object",
          properties: { platform: platformProperty, product_url: productUrlProperty, save_dir: saveDirProperty },
          required: ["platform", "product_url"],
          additionalProperties: false
        }
      },
      {
        name: "ecommerce_reviews",
        description: `\u91C7\u96C6\u6307\u5B9A\u7535\u5546\u5E73\u53F0\u7684\u5546\u54C1\u8BC4\u4EF7\uFF08\u6B63\u6587\u3001\u8BC4\u5206\u3001\u89C4\u683C\u3001\u56FE\u7247\uFF09\u3002\u5404\u56FD\u96F6\u552E\u5E73\u53F0\u4E2D\u53EA\u6709 ${REVIEW_NAMES.join("\u3001")} \u652F\u6301\u8BC4\u4EF7\uFF1Brakuten \u7684 product_url \u8981\u4F20\u641C\u7D22\u6216\u8BE6\u60C5\u7ED3\u679C\u91CC\u7684 reviewUrl\u3002${COMMON_NOTE}`,
        inputSchema: {
          type: "object",
          properties: {
            platform: platformProperty,
            product_url: productUrlProperty,
            targetCount: targetCountProperty("\u671F\u671B\u8FD4\u56DE\u7684\u8BC4\u4EF7\u6570\u91CF\uFF0C\u9ED8\u8BA4 20\uFF0C\u6700\u591A 1000"),
            save_dir: saveDirProperty
          },
          required: ["platform", "product_url"],
          additionalProperties: false
        }
      }
    ];
    function isCommerceTool(toolName) {
      return Object.prototype.hasOwnProperty.call(TOOL_KINDS, toolName);
    }
    function requireText(value, name) {
      const text = typeof value === "string" ? value.trim() : "";
      if (!text) throw new Error(`${name} \u4E0D\u80FD\u4E3A\u7A7A\u3002`);
      return text;
    }
    function toCommerceRequest(toolName, args) {
      const kind = TOOL_KINDS[toolName];
      const input = args && typeof args === "object" ? args : {};
      const platform = String(input.platform ?? "").trim().toLowerCase();
      if (!PLATFORM_NAMES.includes(platform)) {
        throw new Error(`platform \u5FC5\u987B\u662F ${PLATFORM_NAMES.join("\u3001")} \u4E4B\u4E00\u3002`);
      }
      assertRetailKind(platform, kind);
      const params = {};
      if (kind === "search") {
        params.query = requireText(input.query, "query");
        if (params.query.length > MAX_QUERY_LENGTH) throw new Error(`query \u4E0D\u80FD\u8D85\u8FC7 ${MAX_QUERY_LENGTH} \u4E2A\u5B57\u7B26\u3002`);
        if (input.country !== void 0 && input.country !== null && input.country !== "") {
          const country = String(input.country).trim().toUpperCase();
          const countries = PLATFORMS[platform].countries;
          if (!countries) throw new Error(`${PLATFORMS[platform].label}\u4E0D\u652F\u6301 country \u53C2\u6570\u3002`);
          if (!countries.includes(country)) {
            throw new Error(`${PLATFORMS[platform].label}\u7684 country \u5FC5\u987B\u662F ${countries.join("\u3001")} \u4E4B\u4E00\u3002`);
          }
          params.country = country;
        }
      } else {
        params.product_url = requireText(input.product_url, "product_url");
      }
      if (kind !== "product") {
        const targetCount = input.targetCount ?? DEFAULT_TARGET_COUNT;
        if (!Number.isInteger(targetCount) || targetCount < 1 || targetCount > MAX_TARGET_COUNT) {
          throw new Error(`targetCount \u5FC5\u987B\u662F 1-${MAX_TARGET_COUNT} \u7684\u6574\u6570\u3002`);
        }
        params.targetCount = targetCount;
      }
      if (typeof input.save_dir === "string" && input.save_dir.trim()) params.save_dir = input.save_dir.trim();
      return { action: `${platform}_${kind}`, params };
    }
    function getCommerceHomeUrl2(action) {
      const match = /^([a-z0-9]+)_(?:search|product|reviews)$/.exec(String(action || ""));
      return match && PLATFORM_NAMES.includes(match[1]) ? PLATFORMS[match[1]].home : "";
    }
    module2.exports = { COMMERCE_TOOLS, isCommerceTool, toCommerceRequest, getCommerceHomeUrl: getCommerceHomeUrl2 };
  }
});

// result-file-name.js
var require_result_file_name = __commonJS({
  "result-file-name.js"(exports2, module2) {
    function buildResultFileName2(action, params, toSafeFileName2) {
      const target = params.uniqueId || params.query || params.product_url || params.url || params.seller_id;
      const prefix = target ? `${toSafeFileName2(action)}_` : "";
      const country = target && params.country ? `_${toSafeFileName2(params.country)}` : "";
      return `${prefix}${toSafeFileName2(target || action)}${country}_results.json`;
    }
    module2.exports = { buildResultFileName: buildResultFileName2 };
  }
});

// result-history.js
var require_result_history = __commonJS({
  "result-history.js"(exports2, module2) {
    var fs2 = require("fs");
    var path2 = require("path");
    var HISTORY_DIR = "history";
    var RUN_PARAMS = /* @__PURE__ */ new Set(["save_dir", "windowSlot", "collectLimitMs"]);
    var timeStamp = (time) => new Date(time).toISOString().replace(/[-:]/g, "").replace("T", "-").replace(".", "-").replace("Z", "");
    var conditions = (params) => Object.fromEntries(Object.entries(params || {}).filter(([name]) => !RUN_PARAMS.has(name)));
    async function saveResultHistory2({ dataDir, fileName, action, params, data, meta, now = Date.now() }) {
      if (!Array.isArray(data) || !data.some((item) => item && item.error !== true)) return "";
      const dir = path2.join(dataDir, HISTORY_DIR, fileName.replace(/_results\.json$/, ""));
      await fs2.promises.mkdir(dir, { recursive: true });
      const record = { action, params: conditions(params), savedAt: new Date(now).toISOString(), count: data.length, ...meta ? { meta } : {}, data };
      for (let copy = 0; ; copy++) {
        const file = path2.join(dir, `${timeStamp(now)}${copy ? `-${copy}` : ""}.json`);
        try {
          await fs2.promises.writeFile(file, JSON.stringify(record, null, 2), { encoding: "utf8", flag: "wx" });
          return file;
        } catch (error) {
          if (error.code !== "EEXIST") throw error;
        }
      }
    }
    module2.exports = { saveResultHistory: saveResultHistory2 };
  }
});

// result-target.js
var require_result_target = __commonJS({
  "result-target.js"(exports2, module2) {
    var fs2 = require("fs");
    var path2 = require("path");
    var OWNED_FILES = ".result_files.json";
    var isFilePath = (value) => /\.(?:json|csv)$/i.test(value);
    function readOwned(dataDir) {
      try {
        const files = JSON.parse(fs2.readFileSync(path2.join(dataDir, OWNED_FILES), "utf8"));
        return Array.isArray(files) ? files : [];
      } catch (_e) {
        return [];
      }
    }
    function isOwnedFile(dataDir, file) {
      return readOwned(dataDir).includes(file) && fs2.lstatSync(file).isFile();
    }
    function claim(dataDir, file) {
      const files = readOwned(dataDir);
      if (files.includes(file)) return;
      fs2.mkdirSync(dataDir, { recursive: true });
      fs2.writeFileSync(path2.join(dataDir, OWNED_FILES), JSON.stringify([...files, file], null, 2), "utf8");
    }
    function resolveResultTarget2({ saveDir, dataDir, fileName }) {
      const requested = typeof saveDir === "string" ? saveDir.trim() : "";
      if (!requested) return { savePath: path2.join(dataDir, fileName), warning: "" };
      if (!isFilePath(requested)) return { savePath: path2.join(requested, fileName), warning: "" };
      const file = path2.resolve(requested);
      const exists = Boolean(fs2.lstatSync(file, { throwIfNoEntry: false }));
      if (exists && !isOwnedFile(dataDir, file)) {
        return { savePath: path2.join(dataDir, fileName), warning: `${file} \u5DF2\u5B58\u5728\u4E14\u4E0D\u662F Gecho \u521B\u5EFA\u7684\u6587\u4EF6\uFF0C\u6CA1\u6709\u8986\u76D6\uFF0C\u5DF2\u6539\u5B58\u5230\u9ED8\u8BA4\u76EE\u5F55\u3002` };
      }
      claim(dataDir, file);
      return { savePath: file, warning: "" };
    }
    module2.exports = { resolveResultTarget: resolveResultTarget2 };
  }
});

// local-access.js
var require_local_access = __commonJS({
  "local-access.js"(exports2, module2) {
    var LOOPBACK_HOSTS = /* @__PURE__ */ new Set(["127.0.0.1", "localhost", "[::1]"]);
    var EXTENSION_ID = /^[a-p]{32}$/;
    var headerValue = (req, name) => String(req.headers[name] || "").trim();
    var requestOrigin2 = (req) => headerValue(req, "origin").replace(/\/$/, "");
    function isLoopbackHost(host) {
      try {
        return LOOPBACK_HOSTS.has(new URL(`http://${host}`).hostname);
      } catch (_e) {
        return false;
      }
    }
    var extensionOrigins2 = (ids) => new Set(ids.filter((id) => EXTENSION_ID.test(id)).map((id) => `chrome-extension://${id}`));
    var isExtensionRequest2 = (req, origins) => isLoopbackHost(headerValue(req, "host")) && origins.has(requestOrigin2(req));
    function rejectHttpRequest2(req, { pathname, port, websiteOrigins, isWebsitePath: isWebsitePath2, isPublicPage }) {
      if (!isLoopbackHost(headerValue(req, "host"))) return "Host is not allowed";
      const origin = requestOrigin2(req);
      if (origin) {
        if (origin === `http://127.0.0.1:${port}` || origin === `http://localhost:${port}`) return "";
        return websiteOrigins.has(origin) && isWebsitePath2(pathname) ? "" : "Origin is not allowed";
      }
      const site = headerValue(req, "sec-fetch-site");
      if (!site || site === "same-origin" || site === "none") return "";
      return req.method === "GET" && isPublicPage(pathname) ? "" : "Cross-site request is not allowed";
    }
    module2.exports = { extensionOrigins: extensionOrigins2, isExtensionRequest: isExtensionRequest2, rejectHttpRequest: rejectHttpRequest2, requestOrigin: requestOrigin2 };
  }
});

// dev-extensions.js
var require_dev_extensions = __commonJS({
  "dev-extensions.js"(exports2, module2) {
    var fs2 = require("fs");
    var path2 = require("path");
    var { extensionOrigins: extensionOrigins2 } = require_local_access();
    var FILE_NAME = "dev_extensions.json";
    function readDevExtensions2(dataDir) {
      try {
        const ids = JSON.parse(fs2.readFileSync(path2.join(dataDir, FILE_NAME), "utf8"));
        return Array.isArray(ids) ? ids.map(String) : [];
      } catch (_e) {
        return [];
      }
    }
    function allowDevExtension(dataDir, extensionId) {
      const id = String(extensionId || "").trim();
      if (!extensionOrigins2([id]).size) throw new Error("\u6269\u5C55 ID \u5E94\u4E3A 32 \u4F4D a-p \u5B57\u6BCD\uFF0C\u53EF\u5728 chrome://extensions \u67E5\u770B\u3002");
      const ids = [.../* @__PURE__ */ new Set([...readDevExtensions2(dataDir), id])];
      const file = path2.join(dataDir, FILE_NAME);
      fs2.mkdirSync(dataDir, { recursive: true });
      fs2.writeFileSync(file, JSON.stringify(ids, null, 2), "utf8");
      return { status: "allowed", extensions: ids, file };
    }
    module2.exports = { allowDevExtension, readDevExtensions: readDevExtensions2 };
  }
});

// community-tools.js
var require_community_tools = __commonJS({
  "community-tools.js"(exports2, module2) {
    var SORTS = ["relevance", "hot", "top", "new", "comments"];
    var TIME_RANGES = ["all", "year", "month", "week", "day", "hour"];
    var { MAX_TARGET_COUNT } = require_collect_limits();
    var PLATFORMS = {
      reddit: {
        home: "https://www.reddit.com/",
        maxQueryLength: 300,
        search: { action: "reddit_search", fallback: 25, max: MAX_TARGET_COUNT },
        detail: { action: "reddit_post_detail", fallback: 50, max: MAX_TARGET_COUNT },
        urlPattern: /^https:\/\/(?:redd\.it\/\w+|(?:\w+\.)?reddit\.com\/(?:.+\/)?comments\/\w+)/i,
        urlHint: "url \u5FC5\u987B\u662F\u5E26 /comments/ \u7684 Reddit \u5E16\u5B50\u94FE\u63A5\uFF0C\u4E0D\u652F\u6301 /s/ \u5206\u4EAB\u94FE\u63A5\u3002"
      },
      pinterest: {
        home: "https://www.pinterest.com/",
        maxQueryLength: 200,
        search: { action: "pinterest_search", fallback: 25, max: MAX_TARGET_COUNT },
        detail: { action: "pinterest_pin", fallback: 1, max: 1 },
        urlPattern: /^https:\/\/(?:[a-z]{2,3}\.)?pinterest\.com\/pin\/(?:[^/]+--)?\d{6,25}(?:[/?#]|$)/i,
        urlHint: "url \u5FC5\u987B\u662F pinterest.com/pin/\u6570\u5B57ID \u94FE\u63A5\uFF0C\u4E0D\u652F\u6301 pin.it \u77ED\u94FE\u3002"
      },
      youtube: {
        home: "https://www.youtube.com/",
        maxQueryLength: 200,
        search: { action: "youtube_video_search", fallback: 25, max: MAX_TARGET_COUNT },
        detail: { action: "youtube_video_detail", fallback: 50, max: MAX_TARGET_COUNT },
        urlPattern: /^https:\/\/(?:youtu\.be\/|(?:(?:www|m)\.)?youtube\.com\/(?:live\/|watch\?(?:[^#]*&)?v=))[\w-]{11}(?:[/?&#]|$)/,
        urlHint: "url \u5FC5\u987B\u662F YouTube \u666E\u901A\u89C6\u9891\u94FE\u63A5\uFF08/watch?v=\u3001/live/ \u6216 youtu.be\uFF09\uFF0C\u4E0D\u652F\u6301 Shorts\u3002"
      },
      trustpilot: {
        home: "https://www.trustpilot.com/",
        maxQueryLength: 200,
        search: { action: "trustpilot_search", fallback: 25, max: 500 },
        detail: { action: "trustpilot_company", fallback: 50, max: MAX_TARGET_COUNT },
        urlPattern: /^https:\/\/(?:[a-z]{2,3}(?:-[a-z]{2})?\.)?trustpilot\.com\/review\/[\w.%-]{2,253}(?:[/?#]|$)/i,
        urlHint: "url \u5FC5\u987B\u662F trustpilot.com/review/\u516C\u53F8\u57DF\u540D \u94FE\u63A5\u3002"
      },
      instagram: {
        home: "https://www.instagram.com/",
        maxQueryLength: 200,
        search: { action: "instagram_search", fallback: 12, max: 100 }
      },
      threads: {
        home: "https://www.threads.com/",
        maxQueryLength: 200,
        search: { action: "threads_search", fallback: 25, max: 500 }
      },
      tumblr: {
        home: "https://www.tumblr.com/",
        maxQueryLength: 200,
        search: { action: "tumblr_search", fallback: 25, max: 500 }
      }
    };
    var PLATFORM_NAMES = Object.keys(PLATFORMS);
    var ACTION_HOMES = new Map(PLATFORM_NAMES.flatMap((name) => {
      const { home, search, detail } = PLATFORMS[name];
      return [[search.action, home], ...detail ? [[detail.action, home]] : []];
    }));
    var COMMUNITY_TOOLS = [
      {
        name: "community_collect",
        description: "\u91C7\u96C6\u6D77\u5916\u793E\u533A\u5185\u5BB9\uFF0C\u7528\u4E8E\u4E86\u89E3\u771F\u5B9E\u9700\u6C42\u3002platform=reddit\uFF1A\u4F20 query \u641C\u7D22\u5E16\u5B50\uFF08\u6807\u9898\u3001\u793E\u533A\u3001\u5F97\u5206\u3001\u8BC4\u8BBA\u6570\uFF09\uFF0C\u4F20 url \u83B7\u53D6\u5355\u5E16\u6B63\u6587\u548C\u8BC4\u8BBA\u3002platform=pinterest\uFF1A\u4F20 query \u641C\u7D22 Pin\uFF08\u6807\u9898\u3001\u5E97\u94FA\u3001\u4EF7\u683C\u3001\u56FE\u7247\uFF0C\u5DF2\u6392\u9664\u4ED8\u8D39\u63A8\u5E7F\uFF09\uFF0C\u4F20 url \u83B7\u53D6\u5355\u4E2A Pin \u7684\u8BE6\u60C5\uFF08\u63CF\u8FF0\u3001\u4EF7\u683C\u3001\u8BC4\u5206\u3001\u70B9\u8D5E\u6570\u3001\u5916\u94FE\uFF09\u3002platform=youtube\uFF1A\u4F20 query \u641C\u7D22\u666E\u901A\u89C6\u9891\uFF08\u6807\u9898\u3001\u9891\u9053\u3001\u64AD\u653E\u91CF\u3001\u65F6\u957F\uFF09\uFF0C\u4F20 url \u83B7\u53D6\u89C6\u9891\u4FE1\u606F\uFF08\u7CBE\u786E\u53D1\u5E03\u65F6\u95F4\u3001\u6807\u7B7E\u3001\u5206\u7C7B\u3001\u5B8C\u6574\u7B80\u4ECB\u3001\u5B57\u5E55\u8BED\u8A00\uFF09\u548C\u4E00\u7EA7\u8BC4\u8BBA\uFF1B\u770B\u67D0\u4E2A\u9891\u9053\u7684\u5168\u90E8\u89C6\u9891\u8BF7\u7528 market_discovery \u7684 youtube_channel\uFF1BShorts \u8BF7\u7528 youtube_shorts_search\u3002platform=trustpilot\uFF1A\u4F20 query \u641C\u7D22\u54C1\u724C\u6216\u5E97\u94FA\uFF08\u8BC4\u5206\u3001\u8BC4\u4EF7\u6570\uFF09\uFF0C\u4F20 url \u83B7\u53D6\u516C\u53F8\u8BC4\u5206\u5206\u5E03\u548C\u8FD1\u671F\u4E70\u5BB6\u8BC4\u4EF7\uFF0C\u9002\u5408\u5206\u6790\u7ADE\u54C1\u5DEE\u8BC4\u3002platform=instagram\uFF1A\u53EA\u652F\u6301\u4F20 query \u641C\u7D22\u5E16\u5B50\uFF08\u6B63\u6587\u3001\u70B9\u8D5E\u6570\u3001\u53D1\u5E03\u65F6\u95F4\u3001\u9875\u9762\u663E\u793A\u7684\u524D\u51E0\u6761\u8BC4\u8BBA\uFF09\uFF0C\u9700\u8981\u7528\u6237\u5DF2\u767B\u5F55\uFF0C\u4F1A\u9010\u4E2A\u70B9\u5F00\u5E16\u5B50\uFF0C\u6BCF\u6761\u7EA6 4 \u79D2\u3002platform=threads \u6216 tumblr\uFF1A\u53EA\u652F\u6301\u4F20 query \u641C\u7D22\u5E16\u5B50\uFF08\u6B63\u6587\u3001\u70B9\u8D5E\u3001\u8BC4\u8BBA\u3001\u8F6C\u53D1\u6570\uFF09\uFF1Bthreads \u672A\u767B\u5F55\u65F6\u53EA\u80FD\u770B\u5230\u51E0\u6761\uFF0C\u4F1A\u8BF7\u7528\u6237\u767B\u5F55\u3002query \u548C url \u5FC5\u987B\u4E14\u53EA\u80FD\u4F20\u4E00\u4E2A\u3002\u53EA\u8BFB\u53D6\u7528\u6237\u6D4F\u89C8\u5668\u5F53\u524D\u53EF\u89C1\u7684\u5185\u5BB9\uFF0C\u9047\u5230\u767B\u5F55\u6216\u4EBA\u673A\u9A8C\u8BC1\u65F6\u4F1A\u6682\u505C\uFF0C\u5E76\u5728\u6D4F\u89C8\u5668\u91CC\u63D0\u793A\u7528\u6237\u624B\u52A8\u5904\u7406\uFF08\u6700\u591A\u7EA6 4 \u5206\u949F\uFF09\uFF0C\u5B8C\u6210\u540E\u81EA\u52A8\u7EE7\u7EED\uFF1B\u5982\u679C\u8FD4\u56DE LOGIN_REQUIRED \u6216 VERIFICATION_REQUIRED\uFF0C\u8BF7\u8BA9\u7528\u6237\u5728\u5DF2\u6253\u5F00\u7684\u6807\u7B7E\u9875\u5B8C\u6210\u540E\u518D\u91CD\u8BD5\u3002",
        inputSchema: {
          type: "object",
          properties: {
            platform: { type: "string", enum: PLATFORM_NAMES, description: "\u793E\u533A\u5E73\u53F0" },
            query: { type: "string", minLength: 1, maxLength: PLATFORMS.reddit.maxQueryLength, description: "\u641C\u7D22\u5173\u952E\u8BCD\uFF0C\u5EFA\u8BAE\u7528\u82F1\u6587 (\u4F8B\u5982: 'portable blender')\uFF1Breddit \u6700\u591A 300 \u5B57\u7B26\uFF0C\u5176\u4ED6\u5E73\u53F0\u6700\u591A 200" },
            url: { type: "string", description: "\u5E16\u5B50\u3001Pin\u3001\u89C6\u9891\u6216 Trustpilot \u516C\u53F8\u9875\u7684\u5B8C\u6574\u94FE\u63A5\uFF0C\u4F18\u5148\u4F7F\u7528\u641C\u7D22\u7ED3\u679C\u8FD4\u56DE\u7684 url" },
            subreddit: { type: "string", description: "\u4EC5 reddit \u641C\u7D22\u53EF\u7528\uFF1A\u53EA\u5728\u6307\u5B9A\u793E\u533A\u5185\u641C\u7D22 (\u4F8B\u5982: 'BuyItForLife')" },
            sort: { type: "string", enum: SORTS, description: "\u4EC5 reddit \u641C\u7D22\u53EF\u7528\uFF1A\u6392\u5E8F\u65B9\u5F0F\uFF0C\u9ED8\u8BA4 relevance" },
            time_range: { type: "string", enum: TIME_RANGES, description: "\u4EC5 reddit \u641C\u7D22\u53EF\u7528\uFF1A\u53D1\u5E16\u65F6\u95F4\u8303\u56F4\uFF0C\u9ED8\u8BA4 all" },
            targetCount: { type: "integer", minimum: 1, maximum: MAX_TARGET_COUNT, description: "\u641C\u7D22\u65F6\u4E3A\u7ED3\u679C\u6570\uFF08\u9ED8\u8BA4 25\uFF0C\u6700\u591A 1000\uFF0Ctrustpilot\u3001threads\u3001tumblr \u6700\u591A 500\uFF0Cinstagram \u9ED8\u8BA4 12\u3001\u6700\u591A 100\uFF09\uFF1Breddit \u5355\u5E16\u548C youtube \u5355\u4E2A\u89C6\u9891\u65F6\u4E3A\u8BC4\u8BBA\u6570\uFF08\u9ED8\u8BA4 50\uFF0C\u6700\u591A 1000\uFF09\uFF1Btrustpilot \u516C\u53F8\u9875\u65F6\u4E3A\u8BC4\u4EF7\u6570\uFF08\u9ED8\u8BA4 50\uFF0C\u6700\u591A 1000\uFF09\uFF1Bpinterest \u5355\u4E2A Pin \u4E0D\u9700\u8981\u4F20" },
            save_dir: { type: "string", description: "\u53EF\u9009\u7684\u4FDD\u5B58\u76EE\u5F55\u7EDD\u5BF9\u8DEF\u5F84" }
          },
          required: ["platform"],
          additionalProperties: false
        }
      }
    ];
    var isCommunityTool = (toolName) => toolName === "community_collect";
    var readText = (value) => typeof value === "string" ? value.trim() : "";
    function readChoice(value, name, choices) {
      const text = readText(value);
      if (text && !choices.includes(text)) throw new Error(`${name} \u5FC5\u987B\u662F ${choices.join("\u3001")} \u4E4B\u4E00\u3002`);
      return text;
    }
    function readRedditFilters(input) {
      const subreddit = readText(input.subreddit).replace(/^\/?r\//i, "");
      if (subreddit && !/^\w{2,21}$/.test(subreddit)) throw new Error("subreddit \u540D\u79F0\u65E0\u6548\u3002");
      const sort = readChoice(input.sort, "sort", SORTS);
      const timeRange = readChoice(input.time_range, "time_range", TIME_RANGES);
      return { ...subreddit ? { subreddit } : {}, ...sort ? { sort } : {}, ...timeRange ? { time_range: timeRange } : {} };
    }
    function readTargetCount(value, { fallback, max }) {
      const targetCount = value ?? fallback;
      if (!Number.isInteger(targetCount) || targetCount < 1 || targetCount > max) {
        throw new Error(max === 1 ? "\u83B7\u53D6\u5355\u4E2A Pin \u65F6 targetCount \u53EA\u80FD\u662F 1\u3002" : `targetCount \u5FC5\u987B\u662F 1-${max} \u7684\u6574\u6570\u3002`);
      }
      return targetCount;
    }
    function toCommunityRequest(args) {
      const input = args && typeof args === "object" ? args : {};
      const platform = readText(input.platform).toLowerCase();
      if (!PLATFORM_NAMES.includes(platform)) throw new Error(`platform \u5FC5\u987B\u662F ${PLATFORM_NAMES.join("\u3001")} \u4E4B\u4E00\u3002`);
      const query = readText(input.query);
      const url = readText(input.url);
      if (Boolean(query) === Boolean(url)) throw new Error("query \u548C url \u5FC5\u987B\u4E14\u53EA\u80FD\u4F20\u4E00\u4E2A\u3002");
      const config = PLATFORMS[platform];
      const filters = readRedditFilters(input);
      const filterNames = Object.keys(filters);
      if (filterNames.length && (platform !== "reddit" || url)) {
        throw new Error(`${filterNames.join("\u3001")} \u53EA\u80FD\u7528\u4E8E reddit \u641C\u7D22\u3002`);
      }
      if (query.length > config.maxQueryLength) throw new Error(`query \u4E0D\u80FD\u8D85\u8FC7 ${config.maxQueryLength} \u4E2A\u5B57\u7B26\u3002`);
      if (url && !config.detail) throw new Error(`${platform} \u53EA\u652F\u6301 query \u641C\u7D22\u3002`);
      if (url && !config.urlPattern.test(url)) throw new Error(config.urlHint);
      const target = query ? config.search : config.detail;
      const saveDir = readText(input.save_dir);
      return {
        action: target.action,
        params: {
          ...query ? { query } : { url },
          ...filters,
          targetCount: readTargetCount(input.targetCount, target),
          ...saveDir ? { save_dir: saveDir } : {}
        }
      };
    }
    var getCommunityHomeUrl2 = (action) => ACTION_HOMES.get(String(action || "")) || "";
    module2.exports = { COMMUNITY_TOOLS, isCommunityTool, toCommunityRequest, getCommunityHomeUrl: getCommunityHomeUrl2 };
  }
});

// website-tools.js
var require_website_tools = __commonJS({
  "website-tools.js"(exports2, module2) {
    var SOURCES = {
      semrush: { action: "semrush_website", home: "https://www.semrush.com/website/" },
      ahrefs: { action: "ahrefs_website", home: "https://ahrefs.com/traffic-checker/" }
    };
    var DOMAIN = /^(?=.{4,253}$)(?:[a-z\d](?:[a-z\d-]{0,61}[a-z\d])?\.)+[a-z]{2,63}$/;
    var WEBSITE_TOOLS = [
      {
        name: "website_insight",
        description: "\u83B7\u53D6\u4E00\u4E2A\u7F51\u7AD9\u7684\u516C\u5F00\u6D41\u91CF\u6570\u636E\uFF0C\u7528\u4E8E\u5206\u6790\u72EC\u7ACB\u7AD9\u548C\u7ADE\u54C1\u3002source=semrush\uFF08\u9ED8\u8BA4\uFF09\u8BFB\u53D6\u516C\u5F00\u7684\u7F51\u7AD9\u6982\u89C8\u9875\uFF0C\u4E0D\u9700\u8981\u8D26\u53F7\uFF0C\u5168\u81EA\u52A8\uFF1A\u6708\u8BBF\u95EE\u91CF\u548C\u8FD1 3 \u4E2A\u6708\u8D70\u52BF\u3001\u5168\u7403\u548C\u56FD\u5BB6\u6392\u540D\u3001\u56FD\u5BB6\u5206\u5E03\u3001\u8BBE\u5907\u5360\u6BD4\u3001\u6D41\u91CF\u6765\u6E90\u548C\u53BB\u5411\u3001AI \u5E73\u53F0\u6D41\u91CF\u3001\u7ADE\u54C1\u7F51\u7AD9\u3001\u70ED\u95E8\u81EA\u7136\u641C\u7D22\u5173\u952E\u8BCD\u3001\u5916\u94FE\u6570\u3002source=ahrefs \u8BFB\u53D6\u514D\u8D39\u6D41\u91CF\u67E5\u8BE2\uFF1A\u6708\u8BBF\u95EE\u91CF\u3001\u72EC\u7ACB\u8BBF\u5BA2\u3001\u9875\u9762\u6D4F\u89C8\u91CF\u53CA\u53D8\u5316\u3001\u4E3B\u8981\u6E20\u9053\uFF08\u542B\u4ED8\u8D39\u793E\u5A92\uFF09\u7684\u8BBF\u95EE\u91CF\u548C\u5360\u6BD4\u3001\u524D\u51E0\u4E2A\u56FD\u5BB6\u7684\u540D\u79F0\uFF1B\u6BCF\u6B21\u67E5\u8BE2\u90FD\u9700\u8981\u7528\u6237\u5728\u6D4F\u89C8\u5668\u91CC\u5B8C\u6210\u4EBA\u673A\u9A8C\u8BC1\u5E76\u70B9\u201CCheck traffic\u201D\uFF08\u6700\u591A\u7B49\u7EA6 4 \u5206\u949F\uFF09\uFF0C\u53EA\u5728\u7528\u6237\u6307\u5B9A Ahrefs \u6216\u9700\u8981\u72EC\u7ACB\u8BBF\u5BA2\u3001\u6E20\u9053\u6570\u636E\u65F6\u4F7F\u7528\u3002\u6240\u6709\u6570\u5B57\u90FD\u662F\u5E73\u53F0\u4F30\u7B97\u503C\uFF0C\u4E0D\u662F\u7F51\u7AD9\u7684\u771F\u5B9E\u540E\u53F0\u6570\u636E\uFF1B\u5C0F\u7F51\u7AD9\u53EF\u80FD\u6CA1\u6709\u6570\u636E\u3002\u4E00\u6B21\u67E5\u8BE2\u4E00\u4E2A\u7F51\u7AD9\u3002",
        inputSchema: {
          type: "object",
          properties: {
            domain: { type: "string", description: "\u7F51\u7AD9\u57DF\u540D\u6216\u7F51\u5740 (\u4F8B\u5982: 'gymshark.com')" },
            source: { type: "string", enum: Object.keys(SOURCES), description: "\u6570\u636E\u6765\u6E90\uFF0C\u9ED8\u8BA4 semrush" },
            save_dir: { type: "string", description: "\u53EF\u9009\u7684\u4FDD\u5B58\u76EE\u5F55\u7EDD\u5BF9\u8DEF\u5F84" }
          },
          required: ["domain"],
          additionalProperties: false
        }
      }
    ];
    var isWebsiteTool = (toolName) => toolName === "website_insight";
    var readText = (value) => typeof value === "string" ? value.trim() : "";
    function readDomain(value) {
      const text = readText(value);
      let domain = "";
      try {
        domain = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`).hostname.replace(/^www\./, "");
      } catch (_e) {
      }
      if (!DOMAIN.test(domain)) throw new Error("domain \u5FC5\u987B\u662F\u7F51\u7AD9\u57DF\u540D\uFF0C\u4F8B\u5982 gymshark.com\u3002");
      return domain;
    }
    function toWebsiteRequest(args) {
      const input = args && typeof args === "object" ? args : {};
      const domain = readDomain(input.domain);
      const source = readText(input.source) || "semrush";
      if (!Object.hasOwn(SOURCES, source)) throw new Error(`source \u5FC5\u987B\u662F ${Object.keys(SOURCES).join(" \u6216 ")}\u3002`);
      const saveDir = readText(input.save_dir);
      return { action: SOURCES[source].action, params: { domain, query: domain, targetCount: 1, ...saveDir ? { save_dir: saveDir } : {} } };
    }
    var getWebsiteHomeUrl2 = (action) => Object.values(SOURCES).find((source) => source.action === action)?.home || "";
    module2.exports = { WEBSITE_TOOLS, isWebsiteTool, toWebsiteRequest, getWebsiteHomeUrl: getWebsiteHomeUrl2 };
  }
});

// discovery-tools.js
var require_discovery_tools = __commonJS({
  "discovery-tools.js"(exports2, module2) {
    var { MAX_TARGET_COUNT } = require_collect_limits();
    var RANKINGS = ["bestsellers", "new_releases", "most_wished_for", "most_gifted"];
    var MARKETPLACES = ["US", "UK", "DE", "JP", "IN"];
    var CATEGORY = /^[a-z][a-z\d-]{1,40}(?:\/\d{3,15})?$/;
    var SHOP_CATEGORY_URL = /^https:\/\/shop\.tiktok\.com\/[a-z]{2}\/c\/[^/?#]+\/\d+\/?(?:[?#]|$)/i;
    var TIKTOK = "https://www.tiktok.com/";
    var AMAZON = "https://www.amazon.com/";
    var SCENES = {
      tiktok_hashtag: { home: TIKTOK, fallback: 30, max: MAX_TARGET_COUNT },
      tiktok_music: { home: TIKTOK, fallback: 30, max: MAX_TARGET_COUNT },
      tiktok_creator_search: { home: TIKTOK, fallback: 20, max: 500 },
      tiktok_creator_profile: { home: TIKTOK, fallback: 1, max: 1 },
      tiktok_shop_category: { home: "https://shop.tiktok.com/", fallback: 30, max: MAX_TARGET_COUNT },
      amazon_ranking: { home: AMAZON, fallback: 50, max: 50 },
      x_account: { home: "https://x.com/", fallback: 30, max: MAX_TARGET_COUNT },
      youtube_channel: { home: "https://www.youtube.com/", fallback: 30, max: MAX_TARGET_COUNT }
    };
    var SCENE_NAMES = Object.keys(SCENES);
    var DISCOVERY_TOOLS = [
      {
        name: "market_discovery",
        description: "\u9009\u54C1\u3001\u627E\u8FBE\u4EBA\u548C\u8DDF\u8E2A\u8D26\u53F7\u3002scene=tiktok_hashtag\uFF1A\u4F20 query\uFF08\u8BDD\u9898\uFF0C\u4E0D\u5E26 #\uFF09\uFF0C\u8FD4\u56DE\u8BDD\u9898\u4E0B\u7684\u89C6\u9891\u548C\u64AD\u653E\u3001\u4E92\u52A8\u6570\u3001\u4F5C\u8005\u7C89\u4E1D\u6570\u3001\u914D\u4E50\u3001\u7C7B\u76EE\u3002scene=tiktok_music\uFF1A\u4F20 query\uFF08\u89C6\u9891\u7ED3\u679C\u91CC\u7684 music.id \u6216 music.url\uFF09\uFF0C\u8FD4\u56DE\u7528\u540C\u4E00\u6BB5\u97F3\u4E50\u7684\u89C6\u9891\uFF0C\u9002\u5408\u8DDF\u8E2A\u70ED\u95E8\u914D\u4E50\u3002scene=tiktok_creator_search\uFF1A\u4F20 query\uFF08\u5173\u952E\u8BCD\uFF09\uFF0C\u8FD4\u56DE\u8FBE\u4EBA\u5217\u8868\uFF08\u7C89\u4E1D\u6570\u3001\u83B7\u8D5E\u6570\uFF09\u3002scene=tiktok_creator_profile\uFF1A\u4F20 query\uFF08\u8FBE\u4EBA\u7528\u6237\u540D\uFF09\uFF0C\u8FD4\u56DE\u7C89\u4E1D\u3001\u83B7\u8D5E\u3001\u4F5C\u54C1\u6570\u3001\u7B80\u4ECB\u3001\u5916\u94FE\uFF1B\u8981\u770B\u8FBE\u4EBA\u7684\u89C6\u9891\u8BF7\u7528 tiktok_influencer\u3002scene=tiktok_shop_category\uFF1A\u4F20 url\uFF08TikTok Shop \u5206\u7C7B\u9875\u94FE\u63A5\uFF09\uFF0C\u8FD4\u56DE\u8BE5\u5206\u7C7B\u7684\u5546\u54C1\u3001\u4EF7\u683C\u548C\u9500\u91CF\u3002scene=amazon_ranking\uFF1A\u4F20 category\uFF0C\u8FD4\u56DE\u699C\u5355\u5546\u54C1\u7684\u6392\u540D\u3001\u4EF7\u683C\u3001\u8BC4\u5206\u548C\u8BC4\u4EF7\u6570\uFF0Cranking \u9009\u62E9\u699C\u5355\u7C7B\u578B\u3002scene=x_account\uFF1A\u4F20 query\uFF08X \u7528\u6237\u540D\uFF09\uFF0C\u8FD4\u56DE\u8BE5\u8D26\u53F7\u81EA\u5DF1\u53D1\u7684\u63A8\u6587\u3001\u4E92\u52A8\u6570\u548C\u8D26\u53F7\u7684\u7C89\u4E1D\u6570\u3001\u7B80\u4ECB\u3002scene=youtube_channel\uFF1A\u4F20 query\uFF08@\u7528\u6237\u540D\u3001UC \u5F00\u5934\u7684\u9891\u9053\u7F16\u53F7\u6216\u9891\u9053\u94FE\u63A5\uFF09\uFF0C\u8FD4\u56DE\u9891\u9053\u89C6\u9891\u7684\u64AD\u653E\u91CF\u3001\u53D1\u5E03\u65F6\u95F4\uFF0C\u4EE5\u53CA\u9891\u9053\u8BA2\u9605\u6570\u3002\u53EA\u8BFB\u53D6\u7528\u6237\u6D4F\u89C8\u5668\u5F53\u524D\u53EF\u89C1\u7684\u5185\u5BB9\uFF1B\u9047\u5230\u4EBA\u673A\u9A8C\u8BC1\u4F1A\u6682\u505C\u5E76\u63D0\u793A\u7528\u6237\u624B\u52A8\u5B8C\u6210\uFF0C\u5B8C\u6210\u540E\u81EA\u52A8\u7EE7\u7EED\u3002",
        inputSchema: {
          type: "object",
          properties: {
            scene: { type: "string", enum: SCENE_NAMES, description: "\u573A\u666F" },
            query: { type: "string", minLength: 1, maxLength: 200, description: "\u8BDD\u9898\u3001\u5173\u952E\u8BCD\u3001\u97F3\u4E50\u7F16\u53F7\u3001\u7528\u6237\u540D\u6216\u9891\u9053\uFF0C\u6309 scene \u586B\u5199" },
            url: { type: "string", description: "\u4EC5 tiktok_shop_category\uFF1A\u5206\u7C7B\u9875\u94FE\u63A5 (\u4F8B\u5982: 'https://shop.tiktok.com/us/c/skincare/848776')" },
            category: { type: "string", description: "\u4EC5 amazon_ranking\uFF1A\u699C\u5355\u7F51\u5740\u91CC\u7684\u5206\u7C7B\u6807\u8BC6\uFF0C\u4F8B\u5982 kitchen\u3001beauty\u3001electronics\u3001home-garden\u3001toys-and-games\u3001pet-supplies\u3001sporting-goods\u3001fashion\u3001office-products\u3001baby-products\uFF1B\u5B50\u5206\u7C7B\u5199\u6210 'kitchen/289913'" },
            ranking: { type: "string", enum: RANKINGS, description: "\u4EC5 amazon_ranking\uFF1A\u7545\u9500\u3001\u65B0\u54C1\u3001\u5FC3\u613F\u5355\u3001\u793C\u54C1\u699C\uFF0C\u9ED8\u8BA4 bestsellers" },
            marketplace: { type: "string", enum: MARKETPLACES, description: "\u4EC5 amazon_ranking\uFF1A\u7AD9\u70B9\uFF0C\u9ED8\u8BA4 US" },
            page: { type: "integer", minimum: 1, maximum: 2, description: "\u4EC5 amazon_ranking\uFF1A\u6BCF\u9875 50 \u540D\uFF0C\u9ED8\u8BA4 1" },
            targetCount: { type: "integer", minimum: 1, maximum: MAX_TARGET_COUNT, description: "\u7ED3\u679C\u6570\uFF1B\u8BDD\u9898\u3001\u914D\u4E50\u3001\u5206\u7C7B\u3001\u8D26\u53F7\u548C\u9891\u9053\u9ED8\u8BA4 30\u3001\u6700\u591A 1000\uFF0C\u627E\u8FBE\u4EBA\u9ED8\u8BA4 20\u3001\u6700\u591A 500\uFF0C\u699C\u5355\u6BCF\u9875\u6700\u591A 50" },
            save_dir: { type: "string", description: "\u53EF\u9009\u7684\u4FDD\u5B58\u76EE\u5F55\u7EDD\u5BF9\u8DEF\u5F84" }
          },
          required: ["scene"],
          additionalProperties: false
        }
      }
    ];
    var QUERY_PREFIX = { tiktok_hashtag: /^#/, tiktok_creator_profile: /^@/, x_account: /^@/ };
    var QUERY_RULES = {
      tiktok_creator_profile: { pattern: /^[\w.]{2,30}$/, message: "query \u5FC5\u987B\u662F\u8FBE\u4EBA\u7684\u7528\u6237\u540D\uFF0C\u4F8B\u5982 zachking\u3002" },
      tiktok_music: { pattern: /^(?:https:\/\/www\.tiktok\.com\/music\/[^/?#]*-)?\d{6,25}(?:[/?#].*)?$/, message: "query \u5FC5\u987B\u662F\u97F3\u4E50\u7F16\u53F7\u6216\u97F3\u4E50\u9875\u94FE\u63A5\uFF0C\u6765\u81EA\u89C6\u9891\u7ED3\u679C\u7684 music.id \u6216 music.url\u3002" },
      x_account: { pattern: /^(?:https:\/\/(?:www\.)?(?:x|twitter)\.com\/)?\w{1,15}(?:[/?#].*)?$/i, message: "query \u5FC5\u987B\u662F X \u7528\u6237\u540D\uFF0C\u4F8B\u5982 nutribullet\u3002" },
      youtube_channel: { pattern: /^(?:https:\/\/(?:www\.|m\.)?youtube\.com\/(?:@[^/?#\s]{3,90}|channel\/UC[\w-]{22})(?:[/?#].*)?|(?:channel\/)?UC[\w-]{22}|@?[\p{L}\p{M}\p{N}_.·-]{3,30})$/iu, message: "query \u5FC5\u987B\u662F YouTube \u7684 @\u7528\u6237\u540D\u3001UC \u5F00\u5934\u7684\u9891\u9053\u7F16\u53F7\u6216\u9891\u9053\u94FE\u63A5\u3002" }
    };
    var isDiscoveryTool = (toolName) => toolName === "market_discovery";
    var readText = (value) => typeof value === "string" ? value.trim() : "";
    function readChoice(value, name, choices, fallback) {
      const choice = readText(value) || fallback;
      if (!choices.includes(choice)) throw new Error(`${name} \u5FC5\u987B\u662F ${choices.join("\u3001")} \u4E4B\u4E00\u3002`);
      return choice;
    }
    function readTarget(scene, input) {
      if (scene === "amazon_ranking") {
        const category = readText(input.category).toLowerCase();
        if (!CATEGORY.test(category)) throw new Error("amazon_ranking \u5FC5\u987B\u4F20 category\uFF0C\u4F8B\u5982 kitchen \u6216 kitchen/289913\u3002");
        const ranking = readChoice(input.ranking, "ranking", RANKINGS, "bestsellers");
        const marketplace = readChoice(readText(input.marketplace).toUpperCase(), "marketplace", MARKETPLACES, "US");
        const page = input.page ?? 1;
        if (page !== 1 && page !== 2) throw new Error("page \u5FC5\u987B\u662F 1 \u6216 2\u3002");
        return { category, ranking, marketplace, page, query: `${marketplace} ${ranking} ${category} p${page}` };
      }
      if (scene === "tiktok_shop_category") {
        const url = readText(input.url);
        if (!SHOP_CATEGORY_URL.test(url)) throw new Error("tiktok_shop_category \u5FC5\u987B\u4F20 TikTok Shop \u5206\u7C7B\u9875\u94FE\u63A5\uFF0C\u4F8B\u5982 https://shop.tiktok.com/us/c/skincare/848776\u3002");
        return { url };
      }
      const query = readText(input.query).replace(QUERY_PREFIX[scene] || /^$/, "");
      if (!query || query.length > 200) throw new Error(`${scene} \u5FC5\u987B\u4F20 query\uFF0C\u6700\u591A 200 \u4E2A\u5B57\u7B26\u3002`);
      const rule = QUERY_RULES[scene];
      if (rule && !rule.pattern.test(query)) throw new Error(rule.message);
      return { query };
    }
    function toDiscoveryRequest(args) {
      const input = args && typeof args === "object" ? args : {};
      const scene = readChoice(input.scene, "scene", SCENE_NAMES, "");
      const { fallback, max } = SCENES[scene];
      const targetCount = scene === "tiktok_creator_profile" ? 1 : input.targetCount ?? fallback;
      if (!Number.isInteger(targetCount) || targetCount < 1 || targetCount > max) throw new Error(`${scene} \u7684 targetCount \u5FC5\u987B\u662F 1-${max} \u7684\u6574\u6570\u3002`);
      const saveDir = readText(input.save_dir);
      return { action: scene, params: { ...readTarget(scene, input), targetCount, ...saveDir ? { save_dir: saveDir } : {} } };
    }
    var getDiscoveryHomeUrl2 = (action) => Object.hasOwn(SCENES, action) ? SCENES[action].home : "";
    module2.exports = { DISCOVERY_TOOLS, isDiscoveryTool, toDiscoveryRequest, getDiscoveryHomeUrl: getDiscoveryHomeUrl2 };
  }
});

// user-action.js
var require_user_action = __commonJS({
  "user-action.js"(exports2, module2) {
    var REASONS = ["blocked", "checkpoint_required", "login_required"];
    function toUserAction2(progress, action) {
      if (progress?.stage !== "waiting_user") return null;
      const reason = REASONS.includes(progress.reason) ? progress.reason : "blocked";
      return { action: String(action || ""), reason, since: Date.now() };
    }
    function findUserAction2(pendingRequests2) {
      for (const pending of pendingRequests2) if (pending.userAction) return pending.userAction;
      return null;
    }
    function userActionMessage(userAction) {
      if (!userAction) return "";
      return userAction.reason === "login_required" ? "\u91C7\u96C6\u5DF2\u6682\u505C\uFF1A\u8BF7\u7528\u6237\u5728\u6D4F\u89C8\u5668\u4E2D\u767B\u5F55\u8BE5\u5E73\u53F0\uFF0C\u5B8C\u6210\u540E\u4F1A\u81EA\u52A8\u7EE7\u7EED\u3002" : "\u91C7\u96C6\u5DF2\u6682\u505C\uFF1A\u8BF7\u7528\u6237\u5728\u6D4F\u89C8\u5668\u4E2D\u5B8C\u6210\u4EBA\u673A\u9A8C\u8BC1\uFF0C\u5B8C\u6210\u540E\u4F1A\u81EA\u52A8\u7EE7\u7EED\u3002";
    }
    module2.exports = { toUserAction: toUserAction2, findUserAction: findUserAction2, userActionMessage };
  }
});

// attempt-timer.js
var require_attempt_timer = __commonJS({
  "attempt-timer.js"(exports2, module2) {
    function createAttemptTimer2(limitMs, onTimeout) {
      let remaining = limitMs;
      let startedAt = 0;
      let timer = null;
      const resume = () => {
        if (timer || remaining === null) return;
        startedAt = Date.now();
        timer = setTimeout(() => {
          remaining = null;
          timer = null;
          onTimeout();
        }, remaining);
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
    module2.exports = { createAttemptTimer: createAttemptTimer2 };
  }
});

// event-log.js
var require_event_log = __commonJS({
  "event-log.js"(exports2, module2) {
    var fs2 = require("node:fs");
    var KEPT_EVENTS = /* @__PURE__ */ new Set([
      "action_dispatched",
      "action_timeout",
      "extension_result",
      "connection_unavailable",
      "connection_failed",
      "extension_handshake",
      "extension_disconnected",
      "extension_socket_error",
      "extension_origin_rejected",
      "user_action",
      "batch_finished",
      "batch_stopped"
    ]);
    var MAX_BYTES = 1024 * 1024;
    function createEventLog2(filePath, maxBytes = MAX_BYTES) {
      let writes = Promise.resolve();
      const append = async (line) => {
        try {
          const { size } = await fs2.promises.stat(filePath);
          if (size > maxBytes) await fs2.promises.rename(filePath, `${filePath}.1`);
        } catch (_e) {
        }
        await fs2.promises.appendFile(filePath, line, "utf8");
      };
      return (entry) => {
        if (!KEPT_EVENTS.has(entry.event)) return writes;
        writes = writes.then(() => append(`${JSON.stringify(entry)}
`)).catch(() => {
        });
        return writes;
      };
    }
    module2.exports = { createEventLog: createEventLog2 };
  }
});

// partial-hint.js
var require_partial_hint = __commonJS({
  "partial-hint.js"(exports2, module2) {
    var HINTS = {
      COMMENTS_NEED_SIGN_IN: "TikTok \u5F53\u524D\u6CA1\u6709\u767B\u5F55\uFF0C\u53EA\u80FD\u770B\u5230\u524D\u9762\u7EA6 20 \u6761\u8BC4\u8BBA\u3002\u8BF7\u7528\u6237\u5728 Chrome \u91CC\u767B\u5F55 TikTok \u540E\u91CD\u8BD5\u3002",
      COMMENTS_RESTRICTED: "\u9875\u9762\u6807\u6709\u8BC4\u8BBA\uFF0C\u4F46 TikTok \u6CA1\u6709\u8FD4\u56DE\uFF0C\u901A\u5E38\u662F\u77ED\u65F6\u95F4\u91C7\u96C6\u592A\u591A\u88AB\u4E34\u65F6\u9650\u5236\u3002\u8BF7\u9694\u4E00\u6BB5\u65F6\u95F4\u518D\u91C7\uFF0C\u6216\u51CF\u5C11\u6570\u91CF\u3002",
      end_of_results: "\u9875\u9762\u663E\u793A\u6CA1\u6709\u66F4\u591A\u7ED3\u679C\uFF0C\u5DF2\u7ECF\u91C7\u5B8C\u5E73\u53F0\u63D0\u4F9B\u7684\u5168\u90E8\u5185\u5BB9\u3002"
    };
    var HIDDEN_HINT = "\u91C7\u96C6\u7A97\u53E3\u6709\u4E00\u6BB5\u65F6\u95F4\u88AB\u906E\u4F4F\u6216\u6700\u5C0F\u5316\uFF0CChrome \u4F1A\u505C\u6B62\u52A0\u8F7D\u8FD9\u6837\u7684\u9875\u9762\u3002\u8BF7\u8BA9\u7A97\u53E3\u9732\u51FA\u4E00\u90E8\u5206\u540E\u91CD\u8BD5\uFF0C\u53EF\u4EE5\u62FF\u5230\u66F4\u591A\u3002";
    function partialHint({ status, reason, pageHiddenMs } = {}) {
      if (status !== "partial") return "";
      const hints = [HINTS[reason], pageHiddenMs ? HIDDEN_HINT : ""].filter(Boolean);
      return hints.map((hint) => `\u{1F4A1} ${hint}
`).join("");
    }
    module2.exports = { partialHint };
  }
});

// src/results/store.js
var require_store = __commonJS({
  "src/results/store.js"(exports2, module2) {
    "use strict";
    var crypto = require("node:crypto");
    var fs2 = require("node:fs");
    var path2 = require("node:path");
    var HISTORY_DIR = "history";
    var SELECTION_DIR = "selections";
    var MAX_SELECTIONS = 50;
    var RESULT_ID = /^r[0-9a-f]{12}$/;
    var SELECTION_ID = /^s[0-9a-f]{12}$/;
    function resultIdOf(historyPath) {
      if (!historyPath) return "";
      const file = String(historyPath).split(/[\\/]/).slice(-2).join("/");
      return `r${crypto.createHash("sha256").update(file).digest("hex").slice(0, 12)}`;
    }
    var readNames = (dir, withFileTypes) => fs2.promises.readdir(dir, { withFileTypes }).catch(() => []);
    async function listFiles(dataDir) {
      const root = path2.join(dataDir, HISTORY_DIR);
      const folders = (await readNames(root, true)).filter((entry) => entry.isDirectory());
      const groups = await Promise.all(folders.map(async ({ name: folder }) => (await readNames(path2.join(root, folder))).filter((name) => name.endsWith(".json")).map((name) => ({ folder, name, file: path2.join(root, folder, name) }))));
      return groups.flat().sort((a, b) => b.name.localeCompare(a.name));
    }
    async function readRecord({ file }) {
      const record = JSON.parse(await fs2.promises.readFile(file, "utf8"));
      if (!Array.isArray(record?.data)) throw new Error("\u7ED3\u679C\u6587\u4EF6\u5185\u5BB9\u4E0D\u5B8C\u6574");
      return { ...record, action: String(record.action || ""), params: record.params || {}, resultId: resultIdOf(file) };
    }
    async function readResult(dataDir, resultId) {
      if (!RESULT_ID.test(String(resultId))) throw new Error("resultId \u65E0\u6548\uFF0C\u8BF7\u4F7F\u7528\u91C7\u96C6\u7ED3\u679C\u6216 list_results \u7ED9\u51FA\u7684\u7F16\u53F7\u3002");
      const entry = (await listFiles(dataDir)).find(({ file }) => resultIdOf(file) === resultId);
      if (!entry) throw new Error(`\u627E\u4E0D\u5230\u7ED3\u679C ${resultId}\uFF0C\u5B83\u53EF\u80FD\u5DF2\u88AB\u5220\u9664\uFF0C\u6216\u4FDD\u5B58\u5728\u53E6\u4E00\u4E2A\u6570\u636E\u76EE\u5F55\u3002`);
      return readRecord(entry);
    }
    var targetOf = ({ params }) => String(params.query || params.uniqueId || params.product_url || params.url || params.domain || params.seller_id || "");
    async function listResults(dataDir, { limit, match = () => true }) {
      const results = [];
      for (const entry of await listFiles(dataDir)) {
        if (results.length >= limit) break;
        const record = await readRecord(entry).catch(() => null);
        if (!record || !match(record)) continue;
        results.push({
          resultId: record.resultId,
          action: record.action,
          target: targetOf(record),
          count: record.data.length,
          collectedAt: record.savedAt,
          status: record.meta?.status || "ok"
        });
      }
      return results;
    }
    var AMOUNT_PARAMS = /* @__PURE__ */ new Set(["targetCount", "targetPages", "itemLimit", "resultLimit", "candidateLimit", "timeBudgetMs", "includeComments", "collectionMode"]);
    var conditionsOf = ({ action, params }) => JSON.stringify([action, ...Object.entries(params).filter(([name]) => !AMOUNT_PARAMS.has(name)).sort()]);
    async function readPrevious(dataDir, record) {
      const conditions = conditionsOf(record);
      const files = await listFiles(dataDir);
      const current = files.findIndex(({ file }) => resultIdOf(file) === record.resultId);
      for (const entry of files.slice(current + 1).filter(({ folder }) => folder === files[current]?.folder)) {
        const previous = await readRecord(entry).catch(() => null);
        if (previous && conditionsOf(previous) === conditions) return previous;
      }
      return null;
    }
    async function listSelections(dir) {
      const names = (await readNames(dir)).filter((name) => SELECTION_ID.test(name.replace(/\.json$/, "")));
      const files = await Promise.all(names.map(async (name) => ({ file: path2.join(dir, name), time: (await fs2.promises.stat(path2.join(dir, name))).mtimeMs })));
      return files.sort((a, b) => b.time - a.time).map(({ file }) => file);
    }
    async function saveSelection(dataDir, { resultId, indexes }) {
      const dir = path2.join(dataDir, SELECTION_DIR);
      await fs2.promises.mkdir(dir, { recursive: true });
      const selection = { selectionId: `s${crypto.randomBytes(6).toString("hex")}`, resultId, indexes, savedAt: (/* @__PURE__ */ new Date()).toISOString() };
      await fs2.promises.writeFile(path2.join(dir, `${selection.selectionId}.json`), JSON.stringify(selection), "utf8");
      const outdated = (await listSelections(dir)).slice(MAX_SELECTIONS);
      await Promise.all(outdated.map((file) => fs2.promises.rm(file, { force: true })));
      return selection;
    }
    async function readSelection(dataDir, selectionId) {
      const dir = path2.join(dataDir, SELECTION_DIR);
      if (selectionId !== "latest" && !SELECTION_ID.test(String(selectionId))) throw new Error("selectionId \u65E0\u6548\u3002");
      const file = selectionId === "latest" ? (await listSelections(dir))[0] : path2.join(dir, `${selectionId}.json`);
      const text = file && await fs2.promises.readFile(file, "utf8").catch(() => "");
      if (!text) throw new Error("\u6CA1\u6709\u627E\u5230\u52FE\u9009\u8BB0\u5F55\uFF0C\u8BF7\u7528\u6237\u5148\u5728 Gecho \u9875\u9762\u4E0A\u52FE\u9009\u3002");
      return JSON.parse(text);
    }
    module2.exports = { listResults, readPrevious, readResult, readSelection, resultIdOf, saveSelection, targetOf };
  }
});

// batch-collect.js
var require_batch_collect = __commonJS({
  "batch-collect.js"(exports2, module2) {
    var { partialHint } = require_partial_hint();
    var { resultIdOf } = require_store();
    var MAX_TARGETS = 50;
    var DEFAULT_CONCURRENCY = 3;
    var MAX_CONCURRENCY = 4;
    var START_GAP_MS = 1500;
    var POLL_MS = 1e3;
    var TARGET_FIELDS = {
      tiktok_video: "url",
      tiktok_influencer: "uniqueId",
      tiktok_product: "product_url",
      tiktok_search: "query",
      tiktok_shop_search: "query",
      x_search: "query",
      x_post_detail: "url",
      amazon_search: "query",
      amazon_product: "product_url",
      amazon_reviews: "product_url",
      ecommerce_search: "query",
      ecommerce_product: "product_url",
      ecommerce_reviews: "product_url",
      // 链接当作单帖或单个视频，其他当作关键词。
      community_collect: (target) => /^https?:\/\//i.test(target) ? "url" : "query",
      website_insight: "domain"
    };
    var ONE_AT_A_TIME = /* @__PURE__ */ new Set(["amazon_search", "tiktok_product"]);
    var STOP_CODES = /LOGIN_REQUIRED|VERIFICATION_REQUIRED|CHECKPOINT_REQUIRED|(?:^| )BLOCKED$|NETWORK_UNREACHABLE|REGION_(?:UNAVAILABLE|BLOCKED|RESTRICTED)|RATE_LIMIT|CONNECTION_LOST/;
    var COMMENTS_RESTRICTED = "COMMENTS_RESTRICTED";
    var RESTRICTED_LIMIT = 2;
    var BATCH_TOOLS = [
      {
        name: "batch_collect",
        description: "\u4E00\u6B21\u91C7\u96C6\u591A\u4E2A\u76EE\u6807\uFF0C\u4F8B\u5982\u591A\u4E2A TikTok \u89C6\u9891\u7684\u8BE6\u60C5\u548C\u8BC4\u8BBA\u3001\u591A\u4E2A\u5546\u54C1\u7684\u8BE6\u60C5\u3001\u591A\u4E2A\u5173\u952E\u8BCD\u7684\u641C\u7D22\u3002\u4F1A\u5728\u7528\u6237\u6D4F\u89C8\u5668\u91CC\u540C\u65F6\u6253\u5F00\u51E0\u4E2A\u7A97\u53E3\u5E76\u884C\u91C7\u96C6\uFF0C\u6BD4\u9010\u4E2A\u8C03\u7528\u5FEB\u3002\u7ACB\u5373\u8FD4\u56DE job_id\uFF0C\u7528 check_insight_status \u67E5\u8BE2\u8FDB\u5EA6\u548C\u7ED3\u679C\u3002\u9700\u8981\u91C7\u96C6\u7684\u6570\u91CF\u5F88\u5927\uFF08\u4F8B\u5982\u5355\u4E2A\u89C6\u9891 500 \u6761\u4EE5\u4E0A\u8BC4\u8BBA\uFF09\u3001\u62C5\u5FC3\u5355\u6B21\u8C03\u7528\u8D85\u65F6\uFF0C\u4E5F\u53EF\u4EE5\u7528\u5B83\u53EA\u4F20\u4E00\u4E2A\u76EE\u6807\u3002\u53EA\u60F3\u8981 TikTok \u89C6\u9891\u7684\u64AD\u653E\u9875\u4FE1\u606F\u3001\u4E0D\u8981\u8BC4\u8BBA\u65F6\uFF0C\u5728 args \u91CC\u4F20 targetCount: 0\uFF0C\u4F1A\u5FEB\u5F88\u591A\u3002\u67D0\u4E2A\u76EE\u6807\u9047\u5230\u767B\u5F55\u6216\u9A8C\u8BC1\u65F6\uFF0C\u4F1A\u6682\u505C\u5F00\u59CB\u65B0\u7684\u76EE\u6807\u5E76\u63D0\u793A\u7528\u6237\u5904\u7406\uFF1B\u7528\u6237\u6CA1\u6709\u5904\u7406\u65F6\u505C\u6B62\u5269\u4F59\u76EE\u6807\u3002\u91C7\u96C6\u671F\u95F4\u8BF7\u7528\u6237\u4E0D\u8981\u6700\u5C0F\u5316\u6216\u5B8C\u5168\u906E\u4F4F\u91C7\u96C6\u7A97\u53E3\u3002",
        inputSchema: {
          type: "object",
          properties: {
            tool: { type: "string", enum: Object.keys(TARGET_FIELDS), description: "\u5BF9\u6BCF\u4E2A\u76EE\u6807\u6267\u884C\u7684\u5DE5\u5177" },
            targets: { type: "array", minItems: 1, maxItems: MAX_TARGETS, items: { type: "string", minLength: 1 }, description: `\u76EE\u6807\u5217\u8868\uFF0C\u6700\u591A ${MAX_TARGETS} \u4E2A\uFF1A\u94FE\u63A5\u3001\u5173\u952E\u8BCD\u3001\u8FBE\u4EBA\u7528\u6237\u540D\u6216\u57DF\u540D\uFF0C\u6309 tool \u7684\u4E3B\u8981\u53C2\u6570\u586B\u5199` },
            args: { type: "object", description: '\u6BCF\u4E2A\u76EE\u6807\u5171\u7528\u7684\u5176\u4ED6\u53C2\u6570\uFF0C\u4E0E tool \u672C\u8EAB\u7684\u53C2\u6570\u76F8\u540C\uFF0C\u4F8B\u5982 { "targetCount": 100 } \u6216 { "platform": "etsy" }' },
            concurrency: { type: "integer", minimum: 1, maximum: MAX_CONCURRENCY, default: DEFAULT_CONCURRENCY, description: `\u540C\u65F6\u8FDB\u884C\u7684\u6570\u91CF\uFF0C\u9ED8\u8BA4 ${DEFAULT_CONCURRENCY}\uFF0C\u6700\u591A ${MAX_CONCURRENCY}\u3002\u8D8A\u5927\u8D8A\u5FEB\uFF0C\u4E5F\u8D8A\u5BB9\u6613\u89E6\u53D1\u5E73\u53F0\u9A8C\u8BC1\uFF1Bamazon_search \u548C tiktok_product \u56FA\u5B9A\u9010\u4E2A\u8FDB\u884C` },
            save_dir: { type: "string", description: "\u53EF\u9009\u7684\u4FDD\u5B58\u76EE\u5F55\u7EDD\u5BF9\u8DEF\u5F84" }
          },
          required: ["tool", "targets"],
          additionalProperties: false
        }
      }
    ];
    var allowedConcurrency = (tool, concurrency) => ONE_AT_A_TIME.has(tool) ? 1 : concurrency;
    var isBatchTool = (toolName) => toolName === "batch_collect";
    function toBatchRequest(input, toRequest, argumentNames) {
      const { tool, targets, args, concurrency = DEFAULT_CONCURRENCY, save_dir: saveDir } = input && typeof input === "object" ? input : {};
      if (!Object.hasOwn(TARGET_FIELDS, tool || "")) throw new Error(`tool \u5FC5\u987B\u662F ${Object.keys(TARGET_FIELDS).join("\u3001")} \u4E4B\u4E00\u3002`);
      const names = Array.isArray(targets) ? [...new Set(targets.map((target) => String(target ?? "").trim()).filter(Boolean))] : [];
      if (!names.length || names.length > MAX_TARGETS) throw new Error(`targets \u5FC5\u987B\u662F 1-${MAX_TARGETS} \u4E2A\u76EE\u6807\u3002`);
      if (!Number.isInteger(concurrency) || concurrency < 1 || concurrency > MAX_CONCURRENCY) throw new Error(`concurrency \u5FC5\u987B\u662F 1-${MAX_CONCURRENCY} \u7684\u6574\u6570\u3002`);
      if (args !== void 0 && (args === null || typeof args !== "object" || Array.isArray(args))) throw new Error("args \u5FC5\u987B\u662F\u5BF9\u8C61\u3002");
      const known = argumentNames?.(tool);
      const unknown = known ? Object.keys(args || {}).filter((name) => !known.includes(name)) : [];
      if (unknown.length) throw new Error(`${tool} \u4E0D\u652F\u6301\u53C2\u6570 ${unknown.join("\u3001")}\uFF0C\u53EF\u7528\u53C2\u6570\uFF1A${known.join("\u3001")}\u3002`);
      const field = TARGET_FIELDS[tool];
      const items = names.map((target) => {
        const shared = { ...args };
        delete shared.save_dir;
        try {
          return { target, ...toRequest(tool, { ...shared, [typeof field === "function" ? field(target) : field]: target }) };
        } catch (error) {
          throw new Error(`\u76EE\u6807 ${target}\uFF1A${error.message}`);
        }
      });
      return {
        action: "batch_collect",
        params: { tool, items, concurrency: allowedConcurrency(tool, concurrency), ...saveDir ? { save_dir: saveDir } : {} }
      };
    }
    var wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    async function runBatch2({ items, concurrency, runItem, isWaitingUser = () => false, onUpdate = () => {
    }, startGapMs = START_GAP_MS, pollMs = POLL_MS }) {
      const results = items.map(({ target }) => ({ target, status: "skipped" }));
      let next = 0;
      let lastStart = 0;
      let stopCode = "";
      let restricted = 0;
      const worker = async (slot) => {
        for (; ; ) {
          while (!stopCode && isWaitingUser()) await wait(pollMs);
          if (stopCode || next >= items.length) return;
          const index = next++;
          const startAt = Math.max(Date.now(), lastStart + startGapMs);
          lastStart = startAt;
          if (startAt > Date.now()) await wait(startAt - Date.now());
          if (stopCode) return;
          const startedAt = Date.now();
          let result;
          try {
            result = await runItem(items[index], slot);
          } catch (error) {
            result = { status: "failed", errorCode: "BATCH_ITEM_FAILED", errorMessage: error.message };
          }
          results[index] = { target: items[index].target, ...result, elapsedMs: Date.now() - startedAt };
          if (result.status !== "ok" && STOP_CODES.test(`${result.errorCode || ""} ${String(result.reason || "").toUpperCase()}`)) {
            stopCode ||= result.errorCode || String(result.reason).toUpperCase();
          }
          restricted = result.reason === COMMENTS_RESTRICTED ? restricted + 1 : 0;
          if (restricted >= RESTRICTED_LIMIT) stopCode ||= COMMENTS_RESTRICTED;
          onUpdate(results);
        }
      };
      await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, (_, slot) => worker(slot)));
      return { results, stopCode };
    }
    function toBatchItemResult2({ data, meta, errorCode, errorMessage }) {
      const items = Array.isArray(data) ? data : [];
      const usable = items.filter((item) => item && item.error !== true);
      if (!usable.length) {
        const empty = meta?.status === "empty";
        return { status: empty ? "ok" : "failed", count: 0, ...empty ? { reason: "no_result" } : { errorCode: errorCode || "NO_DATA", errorMessage: errorMessage || meta?.reason || "" } };
      }
      const { comment_list: comments, comment_count: pageComments } = usable.length === 1 ? usable[0] : {};
      return {
        status: meta?.status === "partial" ? "partial" : "ok",
        count: usable.length,
        ...Array.isArray(comments) ? { commentCount: comments.length, ...pageComments > comments.length ? { pageCommentCount: pageComments } : {} } : {},
        ...meta?.reason ? { reason: meta.reason } : {},
        ...meta?.pageHiddenMs ? { pageHiddenMs: meta.pageHiddenMs } : {},
        data: usable
      };
    }
    var countStatus = (results, status) => results.filter((item) => item.status === status).length;
    function batchMeta2({ results, stopCode }) {
      const [ok, partial, failed, skipped] = ["ok", "partial", "failed", "skipped"].map((status) => countStatus(results, status));
      return {
        status: ok === results.length ? "ok" : "partial",
        ...stopCode ? { reason: `stopped_${stopCode.toLowerCase()}` } : failed ? { reason: "some_targets_failed" } : partial ? { reason: "some_targets_partial" } : {},
        count: ok + partial,
        targetCount: results.length,
        ok,
        partial,
        failed,
        skipped
      };
    }
    var PREVIEW_ITEMS = 3;
    var PREVIEW_LENGTH = 1200;
    function describeBatch(results, savePath) {
      const lines = results.map((item, index) => {
        const amount = item.count === void 0 ? "" : `\uFF0C${item.count} \u6761`;
        const comments = item.commentCount === void 0 ? "" : `\uFF0C\u8BC4\u8BBA ${item.commentCount} \u6761${item.pageCommentCount ? `\uFF08\u9875\u9762\u663E\u793A\u5171 ${item.pageCommentCount} \u6761\uFF09` : ""}`;
        const reason = item.errorCode || item.reason;
        const resultId = item.historyPath ? `\uFF0C\u7ED3\u679C\u7F16\u53F7 ${resultIdOf(item.historyPath)}` : "";
        return `${index + 1}. ${item.target}\uFF1A${item.status}${amount}${comments}${reason && item.status !== "ok" ? `\uFF08${reason}\uFF09` : ""}${resultId}`;
      });
      const hints = [...new Set(results.map((item) => partialHint(item)).filter(Boolean))];
      const samples = results.filter((item) => item.data?.length).slice(0, PREVIEW_ITEMS).map((item) => `${item.target}
${JSON.stringify(item.data[0], null, 2).slice(0, PREVIEW_LENGTH)}`);
      return `${lines.join("\n")}
${hints.length ? `
${hints.join("")}` : ""}${savePath ? `
\u{1F4C2} \u5B8C\u6574\u6570\u636E: ${savePath}
` : ""}${results.some((item) => item.historyPath) ? "\u7528 get_result \u4F20\u7ED3\u679C\u7F16\u53F7\u8BFB\u53D6\u5355\u4E2A\u76EE\u6807\u7684\u5B8C\u6574\u5185\u5BB9\u3002\n" : ""}${samples.length ? `
\u90E8\u5206\u5185\u5BB9\uFF08\u5DF2\u622A\u65AD\uFF09\uFF1A
${samples.join("\n\n")}` : ""}`;
    }
    module2.exports = { BATCH_TOOLS, allowedConcurrency, isBatchTool, toBatchRequest, runBatch: runBatch2, toBatchItemResult: toBatchItemResult2, batchMeta: batchMeta2, describeBatch };
  }
});

// scheduled-task.js
var require_scheduled_task = __commonJS({
  "scheduled-task.js"(exports2, module2) {
    "use strict";
    var DEFAULT_TRIGGER_ACTION = "start_flywheel_task";
    var DEFAULT_MISFIRE_POLICY = "run_once";
    var DEFAULT_MISFIRE_WINDOW_MS = 60 * 60 * 1e3;
    var DEFAULT_MISFIRE_GRACE_MS = 30 * 1e3;
    function getDefaultTimeZone() {
      return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    }
    function parseScheduleTime(value) {
      const text = String(value || "").trim();
      const match = /^(\d{2}):(\d{2})$/.exec(text);
      if (!match) return null;
      const hour = Number(match[1]);
      const minute = Number(match[2]);
      if (!Number.isInteger(hour) || !Number.isInteger(minute) || hour > 23 || minute > 59) {
        return null;
      }
      return {
        hour,
        minute,
        text: `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`
      };
    }
    function assertTimeZone(timezone) {
      try {
        new Intl.DateTimeFormat("en-US", { timeZone: timezone }).format();
      } catch (_error) {
        throw new Error(`Invalid timezone: ${timezone}`);
      }
    }
    function normalizeMisfirePolicy(payload = {}, fallback = {}) {
      const policy = String(
        payload.misfirePolicy ?? fallback.misfirePolicy ?? DEFAULT_MISFIRE_POLICY
      ).trim().toLowerCase();
      if (!["run_once", "skip", "window"].includes(policy)) {
        throw new Error("misfirePolicy must be one of: run_once, skip, window");
      }
      const rawWindow = payload.misfireWindowMs ?? fallback.misfireWindowMs ?? DEFAULT_MISFIRE_WINDOW_MS;
      const misfireWindowMs = Number(rawWindow);
      if (policy === "window" && (!Number.isFinite(misfireWindowMs) || misfireWindowMs < 0)) {
        throw new Error("misfireWindowMs must be a non-negative number for misfirePolicy=window");
      }
      return policy === "window" ? { misfirePolicy: policy, misfireWindowMs } : { misfirePolicy: policy };
    }
    function normalizeSchedule(schedule = {}) {
      const type = String(schedule.type || "").trim().toLowerCase();
      if (type === "once") {
        const runAtMs = Date.parse(String(schedule.runAt || ""));
        if (!Number.isFinite(runAtMs)) {
          throw new Error("schedule.runAt must be a valid ISO-8601 timestamp");
        }
        return { type: "once", runAt: new Date(runAtMs).toISOString() };
      }
      if (type !== "daily" && type !== "weekly") {
        throw new Error("schedule.type must be one of: once, daily, weekly");
      }
      const time = parseScheduleTime(schedule.time);
      if (!time) throw new Error("schedule.time must use HH:mm (24-hour) format");
      const timezone = String(schedule.timezone || getDefaultTimeZone()).trim();
      assertTimeZone(timezone);
      if (type === "daily") return { type, time: time.text, timezone };
      const days = Array.isArray(schedule.days) ? Array.from(new Set(schedule.days.map(Number))).sort((a, b) => a - b) : [];
      if (!days.length || days.some((day) => !Number.isInteger(day) || day < 0 || day > 6)) {
        throw new Error("schedule.days must contain weekday numbers 0 (Sunday) through 6 (Saturday)");
      }
      return { type, time: time.text, timezone, days };
    }
    function getZonedMinuteParts(timestamp, timezone, formatter) {
      const parts = formatter.formatToParts(new Date(timestamp));
      const values = Object.fromEntries(
        parts.filter((part) => part.type !== "literal").map((part) => [part.type, part.value])
      );
      const weekdayMap = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
      return {
        hour: Number(values.hour),
        minute: Number(values.minute),
        weekday: weekdayMap[values.weekday]
      };
    }
    function calculateNextRunAtMs(schedule, afterMs = Date.now()) {
      if (schedule?.type === "once") {
        const runAtMs = Date.parse(String(schedule.runAt || ""));
        return Number.isFinite(runAtMs) && runAtMs > afterMs ? runAtMs : 0;
      }
      if (schedule?.type !== "daily" && schedule?.type !== "weekly") return 0;
      const time = parseScheduleTime(schedule.time);
      if (!time) return 0;
      const timezone = String(schedule.timezone || getDefaultTimeZone());
      assertTimeZone(timezone);
      const formatter = new Intl.DateTimeFormat("en-US", {
        weekday: "short",
        hour: "2-digit",
        minute: "2-digit",
        hourCycle: "h23",
        timeZone: timezone
      });
      const acceptedDays = schedule.type === "weekly" ? new Set(schedule.days || []) : null;
      const start = Math.floor(afterMs / 6e4) * 6e4 + 6e4;
      const horizon = start + 9 * 24 * 60 * 6e4;
      for (let candidate = start; candidate <= horizon; candidate += 6e4) {
        const parts = getZonedMinuteParts(candidate, timezone, formatter);
        if (parts.hour !== time.hour || parts.minute !== time.minute) continue;
        if (!acceptedDays || acceptedDays.has(parts.weekday)) return candidate;
      }
      return 0;
    }
    function getConfiguredWebsiteOrigin() {
      const raw = String(process.env.GECHO_WEBSITE_URL || "https://gecho.ai/").trim();
      try {
        return new URL(raw).origin;
      } catch (_error) {
        return "https://gecho.ai";
      }
    }
    function normalizeEntryUrl(value) {
      const text = String(value || "").trim();
      if (!text) throw new Error("entryUrl is required");
      let parsed;
      try {
        parsed = new URL(text);
      } catch (_error) {
        throw new Error("entryUrl must be a valid URL");
      }
      if (!["http:", "https:"].includes(parsed.protocol)) {
        throw new Error("entryUrl must use http or https");
      }
      const configuredOrigin = getConfiguredWebsiteOrigin();
      const allowLocal = process.env.GECHO_ALLOW_LOCAL_ENTRY_URL === "1";
      const isLocal = ["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname);
      if (parsed.origin !== configuredOrigin && !(allowLocal && isLocal)) {
        throw new Error("entryUrl must belong to the configured Gecho website origin");
      }
      return parsed.toString();
    }
    function normalizeTaskRef(value) {
      const taskRef = String(value || "").trim();
      if (!taskRef) throw new Error("taskRef is required");
      if (taskRef.length > 200) throw new Error("taskRef must be 200 characters or fewer");
      return taskRef;
    }
    function normalizeTaskVersion(value) {
      const taskVersion = value === void 0 ? 1 : Number(value);
      if (!Number.isInteger(taskVersion) || taskVersion < 1) {
        throw new Error("taskVersion must be a positive integer");
      }
      return taskVersion;
    }
    function normalizeScheduledTask(input = {}, { nowMs = Date.now() } = {}) {
      const taskRef = normalizeTaskRef(input.taskRef);
      const taskVersion = normalizeTaskVersion(input.taskVersion);
      const triggerAction = String(input.triggerAction || DEFAULT_TRIGGER_ACTION).trim();
      if (triggerAction !== DEFAULT_TRIGGER_ACTION) {
        throw new Error(`triggerAction must be ${DEFAULT_TRIGGER_ACTION}`);
      }
      const entryUrl = normalizeEntryUrl(input.entryUrl);
      const schedule = normalizeSchedule(input.schedule);
      const misfire = normalizeMisfirePolicy(input);
      const enabled = input.enabled !== false;
      const nextRunAtMs = enabled ? calculateNextRunAtMs(schedule, nowMs) : 0;
      if (enabled && !nextRunAtMs) {
        throw new Error("The schedule does not have a future execution time");
      }
      return {
        taskRef,
        taskVersion,
        entryUrl,
        triggerAction,
        schedule,
        ...misfire,
        enabled,
        status: enabled ? "scheduled" : "paused",
        nextRunAt: nextRunAtMs ? new Date(nextRunAtMs).toISOString() : null
      };
    }
    function createTriggerPayload(task, triggerId) {
      const normalizedTriggerId = String(triggerId || "").trim();
      if (!normalizedTriggerId) throw new Error("triggerId is required");
      return {
        action: task.triggerAction || DEFAULT_TRIGGER_ACTION,
        params: {
          taskRef: task.taskRef,
          taskVersion: task.taskVersion,
          triggerId: normalizedTriggerId,
          entryUrl: task.entryUrl
        }
      };
    }
    function shouldDispatchMissedRun(task, scheduledForMs, nowMs = Date.now(), { graceMs = DEFAULT_MISFIRE_GRACE_MS } = {}) {
      const lateBy = Math.max(0, nowMs - scheduledForMs);
      if (lateBy <= Math.max(0, Number(graceMs) || 0)) return { dispatch: true };
      if (task.misfirePolicy === "skip") {
        return { dispatch: false, reason: "MISSED_SCHEDULE" };
      }
      if (task.misfirePolicy === "window" && lateBy > Number(task.misfireWindowMs || 0)) {
        return { dispatch: false, reason: "MISSED_SCHEDULE" };
      }
      return { dispatch: true };
    }
    module2.exports = {
      DEFAULT_MISFIRE_GRACE_MS,
      DEFAULT_MISFIRE_POLICY,
      DEFAULT_TRIGGER_ACTION,
      calculateNextRunAtMs,
      createTriggerPayload,
      normalizeMisfirePolicy,
      normalizeSchedule,
      normalizeScheduledTask,
      shouldDispatchMissedRun
    };
  }
});

// scheduled-task-store.js
var require_scheduled_task_store = __commonJS({
  "scheduled-task-store.js"(exports2, module2) {
    "use strict";
    var crypto = require("node:crypto");
    var fs2 = require("node:fs");
    var path2 = require("node:path");
    var {
      calculateNextRunAtMs,
      normalizeScheduledTask
    } = require_scheduled_task();
    function clone(value) {
      return value === void 0 ? value : JSON.parse(JSON.stringify(value));
    }
    function parseTimestamp(value) {
      const timestamp = Date.parse(String(value || ""));
      return Number.isFinite(timestamp) ? timestamp : 0;
    }
    function getPublicScheduledTask2(task) {
      if (!task || typeof task !== "object") return task;
      const { runs = [], ...summary } = task;
      return {
        ...clone(summary),
        nextRunAt: task.enabled && task.status === "scheduled" ? task.nextRunAt || null : null,
        runCount: runs.length,
        latestRun: runs.length ? clone(runs[runs.length - 1]) : null
      };
    }
    var ScheduledTaskStore = class {
      /** normalize 决定任务的内容；默认是官网的飞轮任务，本地监控传入自己的校验。 */
      constructor({ filePath, maxRuns = 100, now = Date.now, idFactory, normalize = normalizeScheduledTask } = {}) {
        if (!filePath) throw new Error("filePath is required");
        this.filePath = filePath;
        this.normalize = normalize;
        this.maxRuns = Math.max(1, Number(maxRuns) || 100);
        this.now = typeof now === "function" ? now : Date.now;
        this.idFactory = typeof idFactory === "function" ? idFactory : () => `schedule-${Date.now()}-${crypto.randomUUID()}`;
        this.jobs = /* @__PURE__ */ new Map();
        this.load();
      }
      load() {
        if (!fs2.existsSync(this.filePath)) return;
        let parsed;
        try {
          parsed = JSON.parse(fs2.readFileSync(this.filePath, "utf8") || "{}");
        } catch (error) {
          const wrapped = new Error(`Failed to load scheduled tasks: ${error.message}`);
          wrapped.code = "SCHEDULED_TASK_STORE_CORRUPT";
          throw wrapped;
        }
        const savedJobs = parsed.jobs && typeof parsed.jobs === "object" ? parsed.jobs : {};
        for (const [key, saved] of Object.entries(savedJobs)) {
          if (!saved || typeof saved !== "object") continue;
          try {
            const restored = this.restoreTask(saved, String(saved.id || key));
            this.jobs.set(restored.id, restored);
          } catch (error) {
            console.warn(`Ignoring invalid scheduled task [${key}]: ${error.message}`);
          }
        }
      }
      restoreTask(saved, id) {
        const normalized = this.normalize(
          { ...saved, enabled: false },
          { nowMs: this.now() }
        );
        const enabled = saved.enabled !== false;
        const savedStatus = String(saved.status || "").trim();
        const terminalOnceStatus = ["dispatched", "completed", "failed", "skipped"].includes(savedStatus) && normalized.schedule.type === "once";
        const status = !enabled || terminalOnceStatus ? terminalOnceStatus ? savedStatus : "paused" : "scheduled";
        const savedNextRunAt = parseTimestamp(saved.nextRunAt);
        const fallbackNextRunAt = normalized.schedule.type === "once" ? parseTimestamp(normalized.schedule.runAt) : calculateNextRunAtMs(normalized.schedule, this.now());
        return {
          ...normalized,
          id,
          enabled: enabled && !terminalOnceStatus,
          status,
          nextRunAt: enabled && !terminalOnceStatus ? new Date(savedNextRunAt || fallbackNextRunAt).toISOString() : null,
          runs: Array.isArray(saved.runs) ? clone(saved.runs).slice(-this.maxRuns) : [],
          lastRun: saved.lastRun ? clone(saved.lastRun) : null,
          lastError: String(saved.lastError || ""),
          createdAt: Number(saved.createdAt || this.now()),
          updatedAt: Number(saved.updatedAt || this.now())
        };
      }
      save() {
        const directory = path2.dirname(this.filePath);
        fs2.mkdirSync(directory, { recursive: true });
        const temporaryPath = `${this.filePath}.tmp-${process.pid}-${Date.now()}`;
        const payload = {
          version: 1,
          savedAt: this.now(),
          jobs: Object.fromEntries(Array.from(this.jobs.entries()).map(([id, job]) => [id, job]))
        };
        fs2.writeFileSync(temporaryPath, JSON.stringify(payload), "utf8");
        try {
          fs2.renameSync(temporaryPath, this.filePath);
        } catch (error) {
          try {
            fs2.unlinkSync(temporaryPath);
          } catch (_ignore) {
          }
          throw error;
        }
      }
      get(id) {
        return clone(this.jobs.get(String(id || ""))) || null;
      }
      list() {
        return Array.from(this.jobs.values()).map(clone);
      }
      findByTaskRef(taskRef) {
        const normalizedRef = String(taskRef || "").trim();
        return Array.from(this.jobs.values()).find((job) => job.taskRef === normalizedRef) || null;
      }
      create(input, nowMs = this.now()) {
        const normalized = this.normalize(input, { nowMs });
        if (this.findByTaskRef(normalized.taskRef)) {
          const error = new Error("A scheduled task with this taskRef already exists");
          error.code = "SCHEDULED_TASK_EXISTS";
          throw error;
        }
        const now = this.now();
        const id = String(input.id || this.idFactory());
        if (this.jobs.has(id)) {
          const error = new Error("A scheduled task with this id already exists");
          error.code = "SCHEDULED_TASK_ID_EXISTS";
          throw error;
        }
        const job = {
          ...normalized,
          id,
          runs: [],
          lastRun: null,
          lastError: "",
          createdAt: now,
          updatedAt: now
        };
        this.jobs.set(job.id, job);
        try {
          this.save();
        } catch (error) {
          this.jobs.delete(job.id);
          throw error;
        }
        return clone(job);
      }
      upsert(input, nowMs = this.now()) {
        const existing = this.findByTaskRef(input?.taskRef);
        if (!existing) return { created: true, job: this.create(input, nowMs) };
        return { created: false, job: this.update(existing.id, input, nowMs) };
      }
      update(id, patch = {}, nowMs = this.now()) {
        const current = this.jobs.get(String(id || ""));
        if (!current) return null;
        const merged = {
          ...current,
          ...patch,
          schedule: patch.schedule === void 0 ? current.schedule : patch.schedule,
          enabled: patch.enabled === void 0 ? current.enabled : patch.enabled
        };
        const normalized = this.normalize(merged, { nowMs });
        if (normalized.taskRef !== current.taskRef) {
          const other = this.findByTaskRef(normalized.taskRef);
          if (other && other.id !== current.id) {
            const error = new Error("A scheduled task with this taskRef already exists");
            error.code = "SCHEDULED_TASK_EXISTS";
            throw error;
          }
        }
        const next = {
          ...current,
          ...normalized,
          runs: Array.isArray(current.runs) ? current.runs.slice(-this.maxRuns) : [],
          lastRun: current.lastRun ? clone(current.lastRun) : null,
          lastError: "",
          updatedAt: this.now()
        };
        this.jobs.set(next.id, next);
        this.save();
        return clone(next);
      }
      updateRuntime(id, patch = {}) {
        const current = this.jobs.get(String(id || ""));
        if (!current) return null;
        const next = { ...current, ...clone(patch), updatedAt: this.now() };
        this.jobs.set(next.id, next);
        this.save();
        return clone(next);
      }
      remove(id) {
        const normalizedId = String(id || "");
        if (!this.jobs.has(normalizedId)) return false;
        this.jobs.delete(normalizedId);
        this.save();
        return true;
      }
      appendRun(id, run) {
        const current = this.jobs.get(String(id || ""));
        if (!current) return null;
        const runs = [...Array.isArray(current.runs) ? current.runs : [], clone(run)].slice(-this.maxRuns);
        const next = {
          ...current,
          runs,
          lastRun: clone(runs[runs.length - 1]),
          updatedAt: this.now()
        };
        this.jobs.set(next.id, next);
        this.save();
        return clone(next);
      }
      updateRun(id, runId, patch = {}) {
        const current = this.jobs.get(String(id || ""));
        if (!current) return null;
        const runs = Array.isArray(current.runs) ? current.runs : [];
        const index = runs.findIndex((run) => run.id === runId);
        if (index < 0) return null;
        const updatedRun = { ...runs[index], ...clone(patch), updatedAt: this.now() };
        const nextRuns = runs.slice();
        nextRuns[index] = updatedRun;
        const next = {
          ...current,
          runs: nextRuns,
          lastRun: clone(updatedRun),
          updatedAt: this.now()
        };
        this.jobs.set(next.id, next);
        this.save();
        return clone(next);
      }
      public(id) {
        return getPublicScheduledTask2(this.get(id));
      }
    };
    function openScheduledTaskStore2(options) {
      try {
        return new ScheduledTaskStore(options);
      } catch (error) {
        console.error(`Failed to load scheduled task store: ${error.message}`);
        try {
          if (fs2.existsSync(options.filePath)) {
            const backupPath = `${options.filePath}.corrupt-${Date.now()}`;
            fs2.renameSync(options.filePath, backupPath);
            console.error(`Corrupted scheduled task file moved to: ${backupPath}`);
          }
        } catch (backupError) {
          console.error(`Failed to back up scheduled task store: ${backupError.message}`);
        }
        return new ScheduledTaskStore(options);
      }
    }
    module2.exports = {
      openScheduledTaskStore: openScheduledTaskStore2,
      ScheduledTaskStore,
      getPublicScheduledTask: getPublicScheduledTask2
    };
  }
});

// scheduled-task-scheduler.js
var require_scheduled_task_scheduler = __commonJS({
  "scheduled-task-scheduler.js"(exports2, module2) {
    "use strict";
    var crypto = require("node:crypto");
    var {
      DEFAULT_MISFIRE_GRACE_MS,
      calculateNextRunAtMs,
      createTriggerPayload,
      shouldDispatchMissedRun
    } = require_scheduled_task();
    function parseTimestamp(value) {
      const timestamp = Date.parse(String(value || ""));
      return Number.isFinite(timestamp) ? timestamp : 0;
    }
    function defaultIdFactory(prefix) {
      return `${prefix}-${Date.now()}-${crypto.randomUUID()}`;
    }
    var ScheduledTaskScheduler2 = class {
      constructor({
        store,
        dispatchTask,
        now = Date.now,
        setTimeoutFn = setTimeout,
        clearTimeoutFn = clearTimeout,
        idFactory = defaultIdFactory,
        misfireGraceMs = DEFAULT_MISFIRE_GRACE_MS,
        onError = (error) => console.error("Scheduled task timer failed:", error.message)
      } = {}) {
        if (!store) throw new Error("store is required");
        if (typeof dispatchTask !== "function") throw new Error("dispatchTask is required");
        this.store = store;
        this.dispatchTask = dispatchTask;
        this.now = typeof now === "function" ? now : Date.now;
        this.setTimeout = setTimeoutFn;
        this.clearTimeout = clearTimeoutFn;
        this.idFactory = typeof idFactory === "function" ? idFactory : defaultIdFactory;
        this.misfireGraceMs = Math.max(0, Number(misfireGraceMs) || 0);
        this.onError = onError;
        this.timer = null;
        this.started = false;
        this.activeTaskIds = /* @__PURE__ */ new Set();
      }
      start() {
        if (this.started) return;
        this.started = true;
        this.arm();
      }
      stop() {
        this.started = false;
        if (this.timer) {
          this.clearTimeout(this.timer);
          this.timer = null;
        }
      }
      getNextRunAt() {
        return this.store.list().filter((task) => task.enabled && task.status === "scheduled" && parseTimestamp(task.nextRunAt) > 0).sort((a, b) => parseTimestamp(a.nextRunAt) - parseTimestamp(b.nextRunAt))[0]?.nextRunAt || null;
      }
      arm() {
        if (!this.started) return;
        if (this.timer) {
          this.clearTimeout(this.timer);
          this.timer = null;
        }
        const nextRunAt = parseTimestamp(this.getNextRunAt());
        if (!nextRunAt) return;
        const delay = Math.max(0, Math.min(nextRunAt - this.now(), 2 ** 31 - 1));
        this.timer = this.setTimeout(() => {
          this.timer = null;
          this.runDue(this.now()).catch((error) => this.onError(error)).finally(() => this.arm());
        }, delay);
        this.timer.unref?.();
      }
      async runDue(nowMs = this.now()) {
        const dueTasks = this.store.list().filter((task) => {
          const nextRunAt = parseTimestamp(task.nextRunAt);
          return task.enabled && task.status === "scheduled" && nextRunAt > 0 && nextRunAt <= nowMs;
        }).sort((a, b) => parseTimestamp(a.nextRunAt) - parseTimestamp(b.nextRunAt));
        const results = [];
        for (const task of dueTasks) {
          results.push(await this.runScheduledTask(task, parseTimestamp(task.nextRunAt), nowMs));
        }
        return results;
      }
      async runNow(id) {
        const task = this.store.get(id);
        if (!task) {
          const error = new Error("Scheduled task not found");
          error.code = "SCHEDULED_TASK_NOT_FOUND";
          throw error;
        }
        return this.executeTask(task, this.now(), "manual", { advanceSchedule: false });
      }
      async runScheduledTask(task, scheduledForMs, nowMs = this.now()) {
        if (this.activeTaskIds.has(task.id)) {
          return { skipped: true, reason: "TASK_ALREADY_RUNNING", taskId: task.id };
        }
        const decision = shouldDispatchMissedRun(task, scheduledForMs, nowMs, {
          graceMs: this.misfireGraceMs
        });
        if (!decision.dispatch) {
          return this.recordSkippedTask(task, scheduledForMs, decision.reason, nowMs);
        }
        return this.executeTask(task, scheduledForMs, "schedule", { advanceSchedule: true });
      }
      createRun(task, scheduledForMs, source) {
        const runId = this.idFactory("run");
        return {
          id: runId,
          triggerId: this.idFactory("trigger"),
          taskRef: task.taskRef,
          taskVersion: task.taskVersion,
          source,
          scheduledFor: new Date(scheduledForMs).toISOString(),
          status: "dispatching",
          startedAt: this.now()
        };
      }
      async executeTask(task, scheduledForMs, source, { advanceSchedule }) {
        if (this.activeTaskIds.has(task.id)) {
          const error = new Error("This scheduled task is already running");
          error.code = "SCHEDULED_TASK_RUNNING";
          throw error;
        }
        this.activeTaskIds.add(task.id);
        const run = this.createRun(task, scheduledForMs, source);
        const nextRunAtMs = advanceSchedule && task.schedule.type !== "once" ? calculateNextRunAtMs(task.schedule, Math.max(scheduledForMs, this.now())) : 0;
        const nextStatusBeforeDispatch = advanceSchedule ? task.schedule.type === "once" ? "dispatching" : "scheduled" : task.status;
        this.store.appendRun(task.id, run);
        this.store.updateRuntime(task.id, {
          status: nextStatusBeforeDispatch,
          nextRunAt: advanceSchedule && nextRunAtMs ? new Date(nextRunAtMs).toISOString() : advanceSchedule ? null : task.nextRunAt,
          lastError: ""
        });
        try {
          const payload = createTriggerPayload(task, run.triggerId);
          const result = await this.dispatchTask(task, { ...run, payload });
          if (result === false || result && result.accepted === false) {
            const error = new Error("Extension rejected the scheduled trigger");
            error.code = "TRIGGER_REJECTED";
            throw error;
          }
          const resultPatch = result && typeof result === "object" ? {
            requestId: result.requestId ? String(result.requestId) : "",
            acknowledged: result.accepted !== false
          } : { acknowledged: true };
          const completedAt = this.now();
          const completedRun = this.store.updateRun(task.id, run.id, {
            status: "dispatched",
            ...resultPatch,
            dispatchedAt: completedAt,
            completedAt
          });
          const current = this.store.get(task.id);
          if (!current) {
            return { task: null, run: completedRun?.lastRun || null, deleted: true };
          }
          const finalStatus = advanceSchedule ? task.schedule.type === "once" ? "dispatched" : current.enabled ? "scheduled" : "paused" : current.status;
          const finalEnabled = advanceSchedule && task.schedule.type === "once" ? false : current.enabled;
          const finalNextRunAt = advanceSchedule ? task.schedule.type === "once" ? null : current.nextRunAt : current.nextRunAt;
          const finalTask = this.store.updateRuntime(task.id, {
            status: finalStatus,
            enabled: finalEnabled,
            nextRunAt: finalNextRunAt,
            lastRun: completedRun?.lastRun || null,
            lastTriggeredAt: completedAt,
            lastError: ""
          });
          return { task: finalTask, run: completedRun?.lastRun || null };
        } catch (error) {
          const failedAt = this.now();
          const failedRun = this.store.updateRun(task.id, run.id, {
            status: "failed",
            error: error.message || "Failed to dispatch scheduled task",
            errorCode: error.code || "TRIGGER_FAILED",
            completedAt: failedAt
          });
          const current = this.store.get(task.id);
          if (!current) {
            return { task: null, run: failedRun?.lastRun || null, deleted: true };
          }
          const finalStatus = advanceSchedule ? task.schedule.type === "once" ? "failed" : current.enabled ? "scheduled" : "paused" : current.status;
          const finalEnabled = advanceSchedule && task.schedule.type === "once" ? false : current.enabled;
          const finalNextRunAt = advanceSchedule ? task.schedule.type === "once" ? null : current.nextRunAt : current.nextRunAt;
          const finalTask = this.store.updateRuntime(task.id, {
            status: finalStatus,
            enabled: finalEnabled,
            nextRunAt: finalNextRunAt,
            lastRun: failedRun?.lastRun || null,
            lastError: error.message || "Failed to dispatch scheduled task"
          });
          return { task: finalTask, run: failedRun?.lastRun || null };
        } finally {
          this.activeTaskIds.delete(task.id);
        }
      }
      recordSkippedTask(task, scheduledForMs, reason, nowMs = this.now()) {
        const run = {
          ...this.createRun(task, scheduledForMs, "schedule"),
          status: "skipped",
          reason,
          completedAt: nowMs
        };
        const nextRunAtMs = task.schedule.type === "once" ? 0 : calculateNextRunAtMs(task.schedule, nowMs);
        this.store.appendRun(task.id, run);
        const finalTask = this.store.updateRuntime(task.id, {
          status: task.schedule.type === "once" ? "skipped" : task.enabled ? "scheduled" : "paused",
          enabled: task.schedule.type === "once" ? false : task.enabled,
          nextRunAt: nextRunAtMs ? new Date(nextRunAtMs).toISOString() : null,
          lastError: reason,
          lastRun: run
        });
        return { task: finalTask, run };
      }
    };
    module2.exports = {
      ScheduledTaskScheduler: ScheduledTaskScheduler2
    };
  }
});

// src/monitors/monitor.js
var require_monitor = __commonJS({
  "src/monitors/monitor.js"(exports2, module2) {
    "use strict";
    var { calculateNextRunAtMs, normalizeMisfirePolicy, normalizeSchedule } = require_scheduled_task();
    var MAX_TARGETS = 20;
    var MAX_MONITORS = 20;
    var MAX_ACTIVE_TARGETS = 50;
    function readItems(items) {
      if (!Array.isArray(items) || !items.length || items.length > MAX_TARGETS) throw new Error(`\u76D1\u63A7\u76EE\u6807\u5FC5\u987B\u662F 1-${MAX_TARGETS} \u4E2A\u3002`);
      return items.map((item) => {
        const target = String(item?.target || "").trim();
        if (!target || !item.action || !item.params || typeof item.params !== "object") throw new Error("\u76D1\u63A7\u76EE\u6807\u65E0\u6548\u3002");
        return { target, action: String(item.action), params: item.params };
      });
    }
    function normalizeMonitor(input = {}, { nowMs = Date.now() } = {}) {
      const items = readItems(input.items);
      const schedule = normalizeSchedule(input.schedule);
      if (schedule.type === "once") throw new Error("\u76D1\u63A7\u53EA\u652F\u6301\u6BCF\u5929\u6216\u6BCF\u5468\u3002");
      const tool = String(input.tool || "");
      const enabled = input.enabled !== false;
      return {
        taskRef: String(input.taskRef || ""),
        taskVersion: 1,
        name: String(input.name || "").trim().slice(0, 80) || `${tool}\uFF1A${items[0].target}`.slice(0, 80),
        tool,
        items,
        schedule,
        // 电脑或 Bridge 当时没有运行，下次启动后补一次。
        ...normalizeMisfirePolicy({ misfirePolicy: "run_once" }),
        // 恢复之后才重新计算连续失败次数。
        resumedAt: Number(input.resumedAt) || 0,
        pausedReason: enabled ? "" : String(input.pausedReason || ""),
        enabled,
        status: enabled ? "scheduled" : "paused",
        nextRunAt: enabled ? new Date(calculateNextRunAtMs(schedule, nowMs)).toISOString() : null
      };
    }
    function assertCapacity(monitors, monitor) {
      const others = monitors.filter(({ id }) => id !== monitor.id);
      if (others.length >= MAX_MONITORS) throw new Error(`\u6700\u591A\u4FDD\u5B58 ${MAX_MONITORS} \u4E2A\u76D1\u63A7\uFF0C\u8BF7\u5148\u5220\u9664\u4E0D\u7528\u7684\u3002`);
      const targets = others.filter(({ enabled }) => enabled).reduce((total, { items }) => total + items.length, monitor.items.length);
      if (targets > MAX_ACTIVE_TARGETS) throw new Error(`\u542F\u7528\u7684\u76D1\u63A7\u5408\u8BA1\u6700\u591A ${MAX_ACTIVE_TARGETS} \u4E2A\u76EE\u6807\uFF0C\u8BF7\u51CF\u5C11\u76EE\u6807\u6216\u6682\u505C\u5176\u4ED6\u76D1\u63A7\u3002`);
    }
    module2.exports = { MAX_TARGETS, assertCapacity, normalizeMonitor };
  }
});

// src/results/entities.js
var require_entities = __commonJS({
  "src/results/entities.js"(exports2, module2) {
    "use strict";
    var METRICS = {
      plays: { label: "\u64AD\u653E", fields: ["playCount", "play_count", "viewCount", "view_count"] },
      likes: { label: "\u8D5E", fields: ["likeCount", "like_count"] },
      comments: { label: "\u8BC4\u8BBA", fields: ["commentCount", "comment_count", "replyCount"] },
      shares: { label: "\u5206\u4EAB", fields: ["shareCount", "share_count", "retweetCount"] },
      score: { label: "\u5F97\u5206", fields: ["score"] },
      sold: { label: "\u9500\u91CF", fields: ["soldCount", "sold_count", "boughtRecentlyCount"] },
      reviews: { label: "\u8BC4\u4EF7\u6570", fields: ["reviewCount", "review_count"] },
      rating: { label: "\u8BC4\u5206", fields: ["rating"] },
      followers: { label: "\u7C89\u4E1D", fields: ["followerCount", "authorFollowerCount", "author_follower_count", "subscriberCount"] }
    };
    var METRIC_NAMES = Object.keys(METRICS);
    var KIND_METRICS = {
      content: ["plays", "likes", "comments", "shares", "score"],
      product: ["rating", "reviews", "sold"],
      account: ["followers", "likes"],
      comment: ["rating", "likes", "score"]
    };
    var CONTENT_FIELDS = ["title", "text", "body", "videoUrl", "video_url", "video_id", ...METRICS.plays.fields, "publishedAt"];
    var isPresent = (value) => value !== void 0 && value !== null && value !== "";
    var pick = (item, names) => item[names.find((name) => isPresent(item[name]))];
    var HTML_ENTITIES = { "&lt;": "<", "&gt;": ">", "&amp;": "&" };
    var toText = (value, max) => isPresent(value) && typeof value !== "object" ? String(value).replace(/&(?:lt|gt|amp);/g, (entity) => HTML_ENTITIES[entity]).replace(/\s+/g, " ").trim().slice(0, max) : "";
    var toUrl = (value) => typeof value === "string" && /^https?:\/\//i.test(value) ? value : "";
    function toNumber(value) {
      if (!isPresent(value) || typeof value === "object" || typeof value === "boolean") return null;
      const number = Number(value);
      return Number.isFinite(number) ? number : null;
    }
    function readMetric(item, name) {
      const field = METRICS[name].fields.find((key) => isPresent(item[key]));
      if (!field) return null;
      const evidence = item.countEvidence?.[field]?.status;
      if (evidence && evidence !== "observed") return null;
      const value = toNumber(item[field]);
      return name === "rating" && value === 0 ? null : value;
    }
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
      if (/_reviews$/.test(action) || Number(item.depth) > 0 || item.role && item.role !== "main") return "comment";
      if (isPresent(item.asin) || isPresent(item.price) || isPresent(item.productUrl) || isPresent(item.product_id)) return "product";
      if (isPresent(pick(item, CONTENT_FIELDS))) return "content";
      return isPresent(pick(item, METRICS.followers.fields)) ? "account" : "";
    }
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
        ...body && body !== title ? { body } : {},
        author: toText(pick(item, ["author", "uniqueId", "userId", "nickname", "authorName"]), 80),
        url: toUrl(pick(item, ["productUrl", "url", "videoUrl", "video_url", "channelUrl"].filter((key) => toUrl(item[key])))),
        cover: toUrl(pick(item, ["cover", "cover_url", "mainImg", "imageUrl", "authorAvatar"]) || media),
        publishedAt: toText(pick(item, ["publishedAt", "date", "createdAt", "publishedText"]), 80),
        ...kind === "product" ? {
          price: toText(item.price, 40),
          currency: toText(item.currency, 8),
          shop: toText(pick(item, ["shopName", "shop_name", "seller", "brand"]), 80)
        } : {},
        metrics: Object.fromEntries(KIND_METRICS[kind].map((metric) => [metric, readMetric(item, metric)]))
      };
    }
    function valueOf(item, name) {
      if (name === "price") return toPrice(item.price);
      if (name === "publishedAt") return Date.parse(item.publishedAt || item.createdAt || "") || null;
      return METRICS[name] ? readMetric(item, name) : null;
    }
    function describeEntity(entity) {
      const metrics = Object.entries(entity.metrics).filter(([, value]) => value !== null).map(([name, value]) => `${METRICS[name].label} ${value}`);
      const parts = [
        entity.title || "\uFF08\u65E0\u6807\u9898\uFF09",
        entity.price && `${entity.price}${entity.currency && !entity.price.includes(entity.currency) ? ` ${entity.currency}` : ""}`,
        entity.shop,
        entity.author && entity.kind !== "account" && `@${entity.author}`,
        metrics.join(" "),
        entity.body,
        entity.publishedAt.slice(0, 10),
        entity.url
      ];
      return `${entity.index + 1}. ${parts.filter(Boolean).join("\uFF5C")}`;
    }
    module2.exports = { KIND_METRICS, METRICS, METRIC_NAMES, describeEntity, toEntity, valueOf };
  }
});

// src/results/compare.js
var require_compare = __commonJS({
  "src/results/compare.js"(exports2, module2) {
    "use strict";
    var { KIND_METRICS, toEntity, valueOf } = require_entities();
    function indexById({ data, action }) {
      const items = /* @__PURE__ */ new Map();
      data.forEach((item, index) => {
        const entity = toEntity(item, index, action);
        const key = entity && (entity.id || entity.url);
        if (key && !items.has(key)) items.set(key, { item, entity });
      });
      return items;
    }
    var changeRate = ({ before, after }) => Math.abs(after - before) / Math.max(Math.abs(before), 1);
    function compareRecords(previous, current) {
      const before = indexById(previous);
      const after = indexById(current);
      const changed = [];
      for (const [key, { item, entity }] of after) {
        const old = before.get(key);
        if (!old) continue;
        const changes = ["price", ...KIND_METRICS[entity.kind]].map((name) => ({ name, before: valueOf(old.item, name), after: valueOf(item, name) })).filter((change) => change.before !== null && change.after !== null && change.before !== change.after);
        if (changes.length) changed.push({ entity, changes });
      }
      const largest = ({ changes }) => Math.max(...changes.map(changeRate));
      return {
        added: [...after].filter(([key]) => !before.has(key)).map(([, { entity }]) => entity),
        removed: [...before].filter(([key]) => !after.has(key)).map(([, { entity }]) => entity),
        changed: changed.sort((a, b) => largest(b) - largest(a)),
        matched: [...after.keys()].filter((key) => before.has(key)).length
      };
    }
    module2.exports = { compareRecords };
  }
});

// src/monitors/report.js
var require_report = __commonJS({
  "src/monitors/report.js"(exports2, module2) {
    "use strict";
    var { compareRecords } = require_compare();
    var { readPrevious, readResult, resultIdOf } = require_store();
    var MAX_ENTRIES = 10;
    var DAY_MS = 864e5;
    var isPartial = ({ meta }) => meta?.status === "partial";
    function findAdded(added, previous, current) {
      const comparable = !isPartial(previous) && !isPartial(current) && previous.data.length >= current.data.length;
      const since = Date.parse(previous.savedAt) - DAY_MS;
      return added.filter(({ kind, publishedAt }) => {
        const time = kind === "content" ? Date.parse(publishedAt) : NaN;
        return Number.isFinite(time) ? time > since : comparable;
      });
    }
    var hasUpdate = ({ added, changed }) => added.length > 0 || changed.some(({ entity }) => entity.kind === "product");
    async function reportTarget(dataDir, { target, status, historyPath, errorCode, errorMessage }) {
      if (!historyPath) return { target, status, errorCode: errorCode || "", errorMessage: errorMessage || "" };
      const current = await readResult(dataDir, resultIdOf(historyPath));
      const previous = await readPrevious(dataDir, current);
      const base = { target, status, resultId: current.resultId, count: current.data.length };
      if (!previous) return { ...base, baseline: true };
      const compared = compareRecords(previous, current);
      const added = findAdded(compared.added, previous, current);
      return {
        ...base,
        baseResultId: previous.resultId,
        baseCollectedAt: previous.savedAt,
        hasUpdate: hasUpdate({ added, changed: compared.changed }),
        counts: { changed: compared.changed.length, added: added.length },
        changed: compared.changed.slice(0, MAX_ENTRIES),
        added: added.slice(0, MAX_ENTRIES)
      };
    }
    async function buildReport(dataDir, results) {
      const targets = [];
      for (const result of results) {
        targets.push(await reportTarget(dataDir, result).catch((error) => ({ target: result.target, status: "failed", errorCode: "COMPARE_FAILED", errorMessage: error.message })));
      }
      return { hasUpdate: targets.some((target) => target.hasUpdate), targets };
    }
    module2.exports = { buildReport };
  }
});

// src/monitors/runtime.js
var require_runtime = __commonJS({
  "src/monitors/runtime.js"(exports2, module2) {
    "use strict";
    var path2 = require("node:path");
    var { allowedConcurrency } = require_batch_collect();
    var { openScheduledTaskStore: openScheduledTaskStore2 } = require_scheduled_task_store();
    var { ScheduledTaskScheduler: ScheduledTaskScheduler2 } = require_scheduled_task_scheduler();
    var { assertCapacity, normalizeMonitor } = require_monitor();
    var { buildReport } = require_report();
    var STORE_FILE = ".monitors.json";
    var MAX_RUNS = 30;
    var CONCURRENCY = 2;
    var MAX_FAILURES = 3;
    var START_DELAY_MS = 6e4;
    var RECENT_MS = 864e5;
    var isUsable = ({ status }) => status === "ok" || status === "partial";
    var trailingFailures = (runs) => {
      const last = runs.findLastIndex((run) => run.status !== "failed");
      return runs.length - 1 - last;
    };
    function createMonitorRuntime2({ dataDir, startBatch, trace = () => {
    }, startDelayMs = START_DELAY_MS }) {
      const store = openScheduledTaskStore2({ filePath: path2.join(dataDir, STORE_FILE), maxRuns: MAX_RUNS, normalize: normalizeMonitor });
      const scheduler = new ScheduledTaskScheduler2({ store, dispatchTask: collect, onError: (error) => console.error(`Monitor failed: ${error.message}`) });
      let startTimer = null;
      async function collect(monitor, run) {
        const { jobId, finished } = startBatch({ tool: monitor.tool, items: monitor.items, concurrency: allowedConcurrency(monitor.tool, CONCURRENCY) });
        trace("monitor_started", { monitorId: monitor.id, jobId, targets: monitor.items.length });
        const results = await finished;
        const report = await buildReport(dataDir, results);
        store.updateRun(monitor.id, run.id, { jobId, report });
        trace("monitor_finished", { monitorId: monitor.id, jobId, hasUpdate: report.hasUpdate });
        if (results.some(isUsable)) return { accepted: true };
        const failed = results.find((result) => result.errorCode) || {};
        pauseAfterFailures(monitor.id);
        throw Object.assign(new Error(failed.errorMessage || "\u6240\u6709\u76EE\u6807\u90FD\u6CA1\u6709\u91C7\u96C6\u6210\u529F"), { code: failed.errorCode || "MONITOR_FAILED" });
      }
      function pauseAfterFailures(id) {
        const current = store.get(id);
        if (!current || trailingFailures(current.runs.slice(0, -1).filter((run) => run.startedAt >= current.resumedAt)) + 1 < MAX_FAILURES) return;
        store.updateRuntime(id, { enabled: false, status: "paused", nextRunAt: null, pausedReason: "FAILED_REPEATEDLY" });
      }
      function closeInterruptedRuns() {
        for (const { id, runs } of store.list()) {
          for (const run of runs) {
            if (run.status === "dispatching") store.updateRun(id, run.id, { status: "failed", errorCode: "INTERRUPTED", error: "Bridge \u5728\u91C7\u96C6\u8FC7\u7A0B\u4E2D\u9000\u51FA" });
          }
        }
      }
      function toPublic(monitor, { runLimit = 1 } = {}) {
        const { id, name, tool, items, schedule, enabled, nextRunAt, pausedReason, runs } = monitor;
        return {
          id,
          name,
          tool,
          targets: items.map(({ target }) => target),
          schedule,
          enabled,
          nextRunAt: enabled ? nextRunAt : null,
          running: scheduler.activeTaskIds.has(id),
          pausedReason,
          runs: runs.slice(-runLimit).reverse().map((run) => ({
            status: run.status === "dispatched" ? "completed" : run.status === "dispatching" ? "running" : run.status,
            startedAt: new Date(run.startedAt).toISOString(),
            jobId: run.jobId || "",
            errorCode: run.errorCode || "",
            error: run.error || "",
            report: run.report || null
          }))
        };
      }
      function create(input) {
        const taskRef = `monitor-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
        assertCapacity(store.list(), normalizeMonitor({ ...input, taskRef }));
        return store.create({ ...input, taskRef, enabled: true });
      }
      function update(id, { name, schedule, enabled }) {
        const current = store.get(id);
        if (!current) return null;
        const patch = Object.fromEntries(Object.entries({ name, schedule, enabled }).filter(([, value]) => value !== void 0));
        if (enabled && !current.enabled) assertCapacity(store.list(), current);
        if (enabled && !current.enabled) patch.resumedAt = Date.now();
        return store.update(id, patch);
      }
      function runNow(id) {
        if (scheduler.activeTaskIds.has(id)) throw Object.assign(new Error("\u8FD9\u4E2A\u76D1\u63A7\u6B63\u5728\u91C7\u96C6\u3002"), { statusCode: 409 });
        scheduler.runNow(id).catch((error) => console.error(`Monitor failed: ${error.message}`));
      }
      async function handleRequest(req, res, { pathname, readJsonBody: readJsonBody2, sendJson: sendJson2 }) {
        const [, id, action] = pathname.match(/^\/monitors(?:\/([^/]+)(?:\/(run))?)?$/) || [null, null, null];
        if (!/^\/monitors(?:\/|$)/.test(pathname)) return false;
        try {
          if (!id && req.method === "GET") {
            sendJson2(res, { monitors: store.list().map((monitor) => toPublic(monitor)) });
          } else if (!id && req.method === "POST" && pathname === "/monitors") {
            const monitor = create(await readJsonBody2(req));
            scheduler.arm();
            sendJson2(res, { monitor: toPublic(monitor) }, 201);
          } else if (!store.get(id)) {
            sendJson2(res, { error: "\u627E\u4E0D\u5230\u8FD9\u4E2A\u76D1\u63A7\u3002" }, 404);
          } else if (action === "run" && req.method === "POST") {
            runNow(id);
            sendJson2(res, { monitor: toPublic(store.get(id)) }, 202);
          } else if (!action && req.method === "GET") {
            sendJson2(res, { monitor: toPublic(store.get(id), { runLimit: MAX_RUNS }) });
          } else if (!action && req.method === "PATCH") {
            const monitor = update(id, await readJsonBody2(req));
            scheduler.arm();
            sendJson2(res, { monitor: toPublic(monitor) });
          } else if (!action && req.method === "DELETE") {
            const monitor = store.get(id);
            store.remove(id);
            scheduler.arm();
            sendJson2(res, { monitor: toPublic(monitor) });
          } else {
            sendJson2(res, { error: "\u4E0D\u652F\u6301\u7684\u64CD\u4F5C\u3002" }, 405);
          }
        } catch (error) {
          sendJson2(res, { error: error.message }, error.statusCode || 400);
        }
        return true;
      }
      function summary() {
        const monitors = store.list();
        const recent = monitors.map(({ lastRun }) => lastRun).filter((run) => run && Date.now() - run.startedAt < RECENT_MS);
        return {
          total: monitors.length,
          enabled: monitors.filter(({ enabled }) => enabled).length,
          updated: recent.filter((run) => run.report?.hasUpdate).length,
          failed: recent.filter((run) => run.status === "failed").length
        };
      }
      function start() {
        closeInterruptedRuns();
        startTimer = setTimeout(() => scheduler.start(), startDelayMs);
        startTimer.unref?.();
      }
      function stop() {
        clearTimeout(startTimer);
        scheduler.stop();
      }
      return { handleRequest, start, stop, summary };
    }
    module2.exports = { createMonitorRuntime: createMonitorRuntime2 };
  }
});

// src/service/compatibility.js
var require_compatibility = __commonJS({
  "src/service/compatibility.js"(exports2, module2) {
    "use strict";
    var path2 = require("node:path");
    var SERVICE_PROTOCOL_VERSION2 = 2;
    function parseVersion(version) {
      const [release, ...prerelease] = String(version || "").split("+")[0].split("-");
      return { release: release.split(".").map((part) => Number(part) || 0), prerelease: prerelease.join("-") };
    }
    function compareVersions(a, b) {
      const left = parseVersion(a);
      const right = parseVersion(b);
      for (let i = 0; i < 3; i += 1) {
        const difference = (left.release[i] || 0) - (right.release[i] || 0);
        if (difference) return difference;
      }
      if (left.prerelease === right.prerelease) return 0;
      if (!left.prerelease) return 1;
      if (!right.prerelease) return -1;
      return left.prerelease.localeCompare(right.prerelease, "en", { numeric: true });
    }
    var samePath = (a, b) => Boolean(a && b) && path2.resolve(String(a)) === path2.resolve(String(b));
    function isOutdated(info, own) {
      const difference = compareVersions(own.version, info.packageVersion);
      if (difference !== 0) return difference > 0;
      if (own.dataDir && info.dataDir && !samePath(own.dataDir, info.dataDir)) return true;
      return samePath(own.servicePath, info.servicePath) && own.sourceMtimeMs > Number(info.startedAt || 0) + 1e3;
    }
    function planService(info, own) {
      if (!info) return "start";
      const protocol = Number(info.serviceProtocolVersion || 0);
      if (protocol > SERVICE_PROTOCOL_VERSION2) return "upgrade";
      const busy = Number(info.activeTasks || 0) > 0;
      if (protocol < SERVICE_PROTOCOL_VERSION2) return busy ? "wait" : "replace";
      return !busy && isOutdated(info, own) ? "replace" : "use";
    }
    module2.exports = { SERVICE_PROTOCOL_VERSION: SERVICE_PROTOCOL_VERSION2, compareVersions, planService };
  }
});

// server.js
var { WebSocketServer } = require_ws();
var http = require("http");
var fs = require("fs");
var path = require("path");
var { spawn, spawnSync } = require("child_process");
var packageJson = require_package();
var { getDefaultDataDir } = require_data_dir();
var {
  createActionResultEnvelope,
  getActionResultMetadata,
  isHardActionResultFailure,
  normalizeActionResult
} = require_action_result();
var { getCommerceHomeUrl } = require_commerce_tools();
var { buildResultFileName } = require_result_file_name();
var { saveResultHistory } = require_result_history();
var { resolveResultTarget } = require_result_target();
var { extensionOrigins, isExtensionRequest, rejectHttpRequest, requestOrigin } = require_local_access();
var { readDevExtensions } = require_dev_extensions();
var { getCommunityHomeUrl } = require_community_tools();
var { getWebsiteHomeUrl } = require_website_tools();
var { getDiscoveryHomeUrl } = require_discovery_tools();
var { toUserAction, findUserAction } = require_user_action();
var { createAttemptTimer } = require_attempt_timer();
var { createEventLog } = require_event_log();
var { runBatch, batchMeta, toBatchItemResult } = require_batch_collect();
var { JOB_COLLECT_LIMIT_MS, RESULT_GRACE_MS } = require_collect_limits();
var { getPublicScheduledTask, openScheduledTaskStore } = require_scheduled_task_store();
var { ScheduledTaskScheduler } = require_scheduled_task_scheduler();
var { createMonitorRuntime } = require_runtime();
var WS_PORT = Number(process["env"].GECHO_WS_PORT || 18792);
var HTTP_PORT = Number(process["env"].GECHO_HTTP_PORT || 18793);
var ONBOARDING_PATH = "/onboarding";
var { SERVICE_PROTOCOL_VERSION } = require_compatibility();
var SERVICE_STARTED_AT = Date.now();
var DEFAULT_DATA_DIR = getDefaultDataDir();
var JOBS_DIR = process["env"].GECHO_DATA_DIR || DEFAULT_DATA_DIR;
var JOBS_STORE_PATH = path.join(JOBS_DIR, ".async_jobs.json");
var JOB_DETAILS_DIR = path.join(JOBS_DIR, "jobs");
var REQUEST_INDEX_PATH = path.join(JOBS_DIR, ".async_request_index.json");
var SCHEDULED_TASKS_STORE_PATH = path.join(JOBS_DIR, ".scheduled_tasks.json");
var BROWSER_CONNECTION_PATH = path.join(JOBS_DIR, ".browser_connection.json");
var ONBOARDING_STATE_PATH = path.join(JOBS_DIR, ".extension_onboarding.json");
var GECHO_EXTENSION_ID = "pjkaeenpekolahdbccjfenjcmanemlbj";
var allowedExtensionOrigins = () => extensionOrigins([GECHO_EXTENSION_ID, ...readDevExtensions(JOBS_DIR)]);
var rejectedExtensionOrigin = "";
var CHROME_EXTENSION_STORE_URL = `https://chromewebstore.google.com/detail/gecho/${GECHO_EXTENSION_ID}`;
var EDGE_EXTENSION_STORE_URL = CHROME_EXTENSION_STORE_URL;
var GECHO_WEBSITE_URL = String(process["env"].GECHO_WEBSITE_URL || "https://gecho.ai/").trim();
var GECHO_ABOUT_URL = String(process["env"].GECHO_ABOUT_URL || "https://www.gecho.ai/about/").trim();
var GECHO_TUTORIAL_URL = String(process["env"].GECHO_TUTORIAL_URL || "").trim();
var GECHO_LOGO_SVG = `<svg width="78" height="22" viewBox="0 0 78 22" fill="none" xmlns="http://www.w3.org/2000/svg">
<g clip-path="url(#clip0_2197_16064)">
<path fill-rule="evenodd" clip-rule="evenodd" d="M0.759766 8.17694C0.759766 7.79789 1.07426 7.49063 1.46221 7.49063H2.58613C4.91383 7.49063 6.8008 5.64694 6.8008 3.37263V2.20586C6.8008 1.82681 7.1153 1.51953 7.50325 1.51953H11.7179C12.1059 1.51953 12.4204 1.82681 12.4204 2.20586V3.37263C12.4204 8.67935 8.01743 12.9813 2.58613 12.9813H1.46221C1.07426 12.9813 0.759766 12.674 0.759766 12.2949V8.17694Z" fill="url(#paint0_linear_2197_16064)"/>
<path fill-rule="evenodd" clip-rule="evenodd" d="M18.8127 12.4333C18.8127 12.8123 18.4982 13.1196 18.1102 13.1196H16.7053C14.3776 13.1196 12.4907 14.9633 12.4907 17.2376V18.4043C12.4907 18.7834 12.1762 19.0907 11.7882 19.0907H7.57352C7.18557 19.0907 6.87109 18.7834 6.87109 18.4043V17.2376C6.87109 11.9308 11.274 7.62891 16.7053 7.62891H18.1102C18.4982 7.62891 18.8127 7.93619 18.8127 8.31526V12.4333Z" fill="url(#paint1_linear_2197_16064)"/>
<path d="M76.4064 11.8507C76.4064 12.7868 76.224 13.6014 75.8593 14.2943C75.4946 14.9751 74.9779 15.504 74.3092 15.8809C73.6406 16.2577 72.8503 16.4462 71.9385 16.4462C71.0389 16.4462 70.2487 16.2638 69.5679 15.8991C68.8992 15.5222 68.3825 14.9873 68.0178 14.2943C67.6531 13.6011 67.4707 12.7868 67.4707 11.8507C67.4707 10.9024 67.6531 10.0879 68.0178 9.40706C68.3947 8.72624 68.9174 8.20348 69.5861 7.83876C70.2669 7.46188 71.0511 7.27344 71.9385 7.27344C72.8382 7.27344 73.6229 7.46188 74.291 7.83876C74.9596 8.21563 75.4763 8.74448 75.8411 9.42529C76.2179 10.1061 76.4064 10.9146 76.4064 11.8507ZM71.9385 9.09704C71.2942 9.09704 70.7775 9.34019 70.3885 9.82649C70.0116 10.3128 69.8232 10.9875 69.8232 11.8507C69.8232 12.726 70.0055 13.4068 70.3702 13.8931C70.7471 14.3673 71.2699 14.6043 71.9385 14.6043C72.6072 14.6043 73.1239 14.3612 73.4886 13.8749C73.8655 13.3886 74.0539 12.7139 74.0539 11.8507C74.0539 10.9875 73.8655 10.3128 73.4886 9.82649C73.1117 9.34019 72.595 9.09704 71.9385 9.09704Z" fill="#161722"/>
<path d="M65.5668 12.4875H63.2509V10.828C63.2509 10.2202 63.0867 9.78251 62.7585 9.51504C62.4424 9.23542 62.0351 9.09561 61.5367 9.09561C61.1112 9.09561 60.7282 9.17464 60.3878 9.33268C60.0474 9.49073 59.7556 9.67309 59.5125 9.87977L59.3848 8.01969C59.6766 7.83733 60.0352 7.66712 60.4607 7.50908C60.8983 7.35103 61.3908 7.27201 61.9379 7.27201C63.032 7.27201 63.9074 7.55771 64.5639 8.1291C65.2325 8.7005 65.5668 9.56367 65.5668 10.7186V12.4875ZM57.543 11.3569H59.8589V16.153C59.7617 16.1773 59.6158 16.2077 59.4213 16.2442C59.2389 16.2806 59.0322 16.2989 58.8013 16.2989C58.3757 16.2989 58.0594 16.2198 57.853 16.0618C57.6463 15.9037 57.543 15.6241 57.543 15.2229V11.3569ZM63.2509 11.3569L65.5668 11.3751V16.153C65.4696 16.1773 65.3237 16.2077 65.1292 16.2442C64.9468 16.2806 64.7466 16.2989 64.5274 16.2989C64.0897 16.2989 63.7674 16.2198 63.5609 16.0618C63.3542 15.9037 63.2509 15.6241 63.2509 15.2229V11.3569ZM59.8589 12.5422H57.543V4.31776C57.6402 4.28129 57.7861 4.2509 57.9806 4.22658C58.1752 4.19011 58.3818 4.17188 58.6007 4.17188C59.0383 4.17188 59.3547 4.2509 59.5489 4.40894C59.7556 4.55483 59.8589 4.83445 59.8589 5.2478V12.5422Z" fill="#161722"/>
<path d="M53.1412 9.11528C52.4239 9.11528 51.816 9.35235 51.3176 9.82649C50.8313 10.3006 50.5881 10.9814 50.5881 11.8689C50.5881 12.7564 50.8252 13.4312 51.2993 13.8931C51.7735 14.355 52.3874 14.5861 53.1412 14.5861C53.5667 14.5861 53.9375 14.5314 54.2536 14.422C54.5697 14.3004 54.8432 14.1728 55.0742 14.039C55.2566 14.1606 55.3964 14.3004 55.4936 14.4584C55.5909 14.6043 55.6395 14.7867 55.6395 15.0055C55.6395 15.4189 55.3903 15.7593 54.8918 16.0268C54.4055 16.2942 53.7551 16.4279 52.9406 16.4279C52.0166 16.4279 51.196 16.2577 50.4787 15.9173C49.7736 15.5769 49.2265 15.072 48.8375 14.4037C48.4484 13.7229 48.2539 12.878 48.2539 11.8689C48.2539 10.8477 48.4606 9.99669 48.8739 9.31588C49.2994 8.63506 49.8648 8.12445 50.5699 7.78405C51.275 7.44364 52.0409 7.27344 52.8676 7.27344C53.6822 7.27344 54.3326 7.41933 54.8189 7.7111C55.3052 7.99072 55.5483 8.33721 55.5483 8.75056C55.5483 8.94508 55.4997 9.12136 55.4024 9.27941C55.3052 9.42529 55.1836 9.55295 55.0377 9.66236C54.8067 9.52863 54.5332 9.40706 54.2171 9.29764C53.9132 9.17607 53.5545 9.11528 53.1412 9.11528Z" fill="#161722"/>
<path d="M39.955 13.0178L39.8456 11.3948L44.6964 10.6836C44.6599 10.2338 44.4836 9.84472 44.1675 9.51647C43.8514 9.17607 43.4016 9.00587 42.818 9.00587C42.198 9.00587 41.6874 9.21862 41.2862 9.64413C40.885 10.0696 40.6787 10.6775 40.6662 11.4677L40.7209 12.4525C40.8182 13.2062 41.1099 13.7655 41.5962 14.1302C42.0947 14.4828 42.7147 14.659 43.4563 14.659C43.9669 14.659 44.4411 14.5861 44.8787 14.4402C45.3164 14.2822 45.6629 14.118 45.9182 13.9478C46.0883 14.0451 46.2282 14.1788 46.3376 14.349C46.447 14.5192 46.5017 14.7016 46.5017 14.8961C46.5017 15.2122 46.3619 15.4918 46.0823 15.735C45.8027 15.966 45.4197 16.1422 44.9334 16.2638C44.4593 16.3854 43.9183 16.4462 43.3104 16.4462C42.3621 16.4462 41.5233 16.2699 40.7938 15.9173C40.0766 15.5648 39.5112 15.042 39.0979 14.349C38.6967 13.6439 38.4961 12.7807 38.4961 11.7595C38.4961 11.0058 38.6116 10.3493 38.8426 9.79001C39.0736 9.21862 39.3897 8.75056 39.7909 8.38584C40.192 8.00896 40.6479 7.72934 41.1586 7.54698C41.6813 7.36462 42.2345 7.27344 42.818 7.27344C43.6204 7.27344 44.3256 7.43756 44.9334 7.76581C45.5413 8.0819 46.0154 8.52565 46.3558 9.09704C46.6962 9.66844 46.8664 10.3249 46.8664 11.0665C46.8664 11.4069 46.7753 11.6623 46.5929 11.8325C46.4227 12.0027 46.1796 12.1121 45.8635 12.1607L39.955 13.0178Z" fill="#161722"/>
<path d="M36.6483 10.79V14.6378C36.6483 14.9418 36.5815 15.1788 36.4477 15.349C36.314 15.5071 36.1134 15.6591 35.8459 15.8049C35.5177 15.9873 35.0557 16.1393 34.46 16.2608C33.8643 16.3946 33.2686 16.4614 32.6729 16.4614C31.5301 16.4614 30.4967 16.2608 29.5727 15.8597C28.6609 15.4463 27.9436 14.8141 27.4209 13.9631C26.8981 13.0999 26.6367 11.9997 26.6367 10.6624C26.6367 9.37369 26.9042 8.29776 27.4391 7.43459C27.974 6.55926 28.6913 5.90276 29.591 5.46509C30.4906 5.02743 31.4875 4.80859 32.5817 4.80859C33.3111 4.80859 33.9494 4.88762 34.4965 5.04566C35.0435 5.19155 35.463 5.39823 35.7548 5.66569C36.0587 5.92099 36.2107 6.20669 36.2107 6.52278C36.2107 6.76593 36.1438 6.97869 36.0101 7.16105C35.8885 7.34341 35.7365 7.48322 35.5542 7.58048C35.2381 7.38596 34.849 7.19752 34.387 7.01516C33.9372 6.8328 33.3901 6.74162 32.7458 6.74162C32.0407 6.74162 31.4085 6.89358 30.8493 7.19752C30.3022 7.50145 29.8706 7.9452 29.5545 8.52875C29.2384 9.11231 29.0804 9.81744 29.0804 10.6441C29.0804 11.5316 29.2384 12.2611 29.5545 12.8325C29.8706 13.4039 30.3022 13.8294 30.8493 14.109C31.3963 14.3886 32.0164 14.5284 32.7093 14.5284C33.0619 14.5284 33.3841 14.498 33.6758 14.4372C33.9676 14.3643 34.1925 14.2914 34.3506 14.2184V11.7018H32.0164C31.9556 11.5924 31.9009 11.4587 31.8522 11.3006C31.8036 11.1426 31.7793 10.9663 31.7793 10.7718C31.7793 10.4557 31.8522 10.2186 31.9981 10.0606C32.1562 9.90254 32.3568 9.82351 32.5999 9.82351H35.6636C35.9675 9.82351 36.2046 9.90861 36.3748 10.0788C36.5571 10.249 36.6483 10.4861 36.6483 10.79Z" fill="#161722"/>
</g>
<defs>
<linearGradient id="paint0_linear_2197_16064" x1="6.59008" y1="1.51953" x2="6.59008" y2="12.9813" gradientUnits="userSpaceOnUse"><stop stop-color="#90E4F8"/><stop offset="1" stop-color="#4BE9FF"/></linearGradient>
<linearGradient id="paint1_linear_2197_16064" x1="8.41648" y1="19.0907" x2="17.4951" y2="7.42357" gradientUnits="userSpaceOnUse"><stop stop-color="#598EFF"/><stop offset="1" stop-color="#8E59FF"/></linearGradient>
<clipPath id="clip0_2197_16064"><rect width="77.5033" height="21.2754" fill="white"/></clipPath>
</defs></svg>`;
var GECHO_LOGO_DATA_URI = `data:image/svg+xml;base64,${Buffer.from(GECHO_LOGO_SVG).toString("base64")}`;
var JOB_TTL_MS = Number(process["env"].GECHO_JOB_TTL_MS || 3 * 24 * 60 * 60 * 1e3);
var MAX_PERSISTED_JOBS = Number(process["env"].GECHO_MAX_PERSISTED_JOBS || 2e3);
var CLEANUP_INTERVAL_MS = Number(process["env"].GECHO_CLEANUP_INTERVAL_MS || 10 * 60 * 1e3);
var EXTENSION_CONNECT_TIMEOUT_MS = Math.max(1e3, Number(process["env"].GECHO_EXTENSION_CONNECT_TIMEOUT_MS || 3e4));
var EXTENSION_RECONNECT_PROBE_TIMEOUT_MS = Math.max(1e3, Number(process["env"].GECHO_EXTENSION_RECONNECT_PROBE_TIMEOUT_MS || 1e4));
var EXTENSION_ONBOARDING_TIMEOUT_MS = Math.max(5e3, Number(process["env"].GECHO_EXTENSION_ONBOARDING_TIMEOUT_MS || 12e4));
var EXTENSION_CONNECT_POLL_MS = 500;
var EXTENSION_READY_GRACE_MS = Math.max(0, Number(process["env"].GECHO_EXTENSION_READY_GRACE_MS || 1500));
var SCHEDULED_MAX_RUNS_PER_TASK = Math.max(10, Number(process["env"].GECHO_SCHEDULED_MAX_RUNS_PER_TASK || 100));
var SCHEDULED_MISFIRE_GRACE_MS = Math.max(0, Number(process["env"].GECHO_SCHEDULED_MISFIRE_GRACE_MS || 3e4));
var SCHEDULED_TRIGGER_TIMEOUT_MS = Math.max(1e3, Number(process["env"].GECHO_SCHEDULED_TRIGGER_TIMEOUT_MS || 3e4));
var AUTO_LAUNCH_BROWSER = process["env"].GECHO_AUTO_LAUNCH_BROWSER !== "0";
var AUTO_OPEN_ONBOARDING_ON_FIRST_START = process["env"].GECHO_AUTO_OPEN_ONBOARDING_ON_FIRST_START !== "0";
var AUTO_CLOSE_LAUNCHED_BROWSER = process["env"].GECHO_AUTO_CLOSE_LAUNCHED_BROWSER !== "0";
var AUTO_LAUNCH_BROWSER_DRY_RUN = process["env"].GECHO_AUTO_LAUNCH_BROWSER_DRY_RUN === "1";
var AUTO_LAUNCH_BROWSER_COOLDOWN_MS = Math.max(0, Number(process["env"].GECHO_AUTO_LAUNCH_BROWSER_COOLDOWN_MS || 1e4));
var extensionSocket = null;
var wss = null;
var extensionConnections = /* @__PURE__ */ new Map();
var extensionConnectionCounter = 1;
var lastExtensionConnectedAt = 0;
var lastBrowserConnection = null;
var browserLaunchPromise = null;
var lastBrowserLaunchAt = 0;
var lastStoreOpenAt = 0;
var lastOnboardingPageOpenAt = 0;
var firstStartOnboardingOpenedAt = 0;
var onboardingRuntime = { stage: "idle", updatedAt: Date.now() };
var activeCollections = /* @__PURE__ */ new Set();
var STATUS_ACTIONS = /* @__PURE__ */ new Set(["get_auth_state", "get_collect_stats"]);
var bridgeOwnedBrowserSessions = /* @__PURE__ */ new Map();
var bridgeBrowserSessionCounter = 1;
var pendingRequests = /* @__PURE__ */ new Map();
var requestIdCounter = 1;
var shuttingDown = false;
var lastDispatchedRequestId = "";
var scheduledTaskStore = null;
var scheduledTaskScheduler = null;
var monitorRuntime = null;
var BRIDGE_TRACE_LIMIT = 100;
var bridgeTrace = [];
var writeEventLog = createEventLog(path.join(JOBS_DIR, "bridge_events.jsonl"));
function traceBridgeEvent(event, details = {}) {
  const entry = { at: Date.now(), event, ...details };
  bridgeTrace.push(entry);
  void writeEventLog(entry);
  if (bridgeTrace.length > BRIDGE_TRACE_LIMIT) bridgeTrace.shift();
}
function updateOnboardingRuntime(update) {
  onboardingRuntime = { ...onboardingRuntime, ...update, updatedAt: Date.now() };
  traceBridgeEvent("onboarding_state_changed", { stage: onboardingRuntime.stage, browser: onboardingRuntime.browser || "" });
}
var asyncJobs = /* @__PURE__ */ new Map();
var requestIndex = /* @__PURE__ */ new Map();
var ASYNC_ATTEMPT_TIMEOUT_MS = 36e4;
var SYNC_ATTEMPT_TIMEOUT_MS = 6e5;
var STATS_TIMEOUT_MS = 5e3;
var persistJobsTimer = null;
var persistRequestIndexTimer = null;
var cleanupTimer = null;
var writeQueue = Promise.resolve();
function ensureJobsDirReady() {
  if (!fs.existsSync(JOBS_DIR)) {
    fs.mkdirSync(JOBS_DIR, { recursive: true });
  }
}
function ensureJobDetailsDirReady() {
  ensureJobsDirReady();
  if (!fs.existsSync(JOB_DETAILS_DIR)) {
    fs.mkdirSync(JOB_DETAILS_DIR, { recursive: true });
  }
}
function getJobDetailPath(jobId) {
  return path.join(JOB_DETAILS_DIR, `${jobId}.json`);
}
function writeFileAtomic(targetPath, content) {
  const tmpPath = `${targetPath}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmpPath, content, "utf8");
  try {
    fs.renameSync(tmpPath, targetPath);
  } catch (e) {
    if (e && (e.code === "EEXIST" || e.code === "EPERM")) {
      try {
        fs.unlinkSync(targetPath);
      } catch (_ignore) {
      }
      fs.renameSync(tmpPath, targetPath);
    } else {
      try {
        fs.unlinkSync(tmpPath);
      } catch (_ignore) {
      }
      throw e;
    }
  }
}
function enqueueWrite(task, label = "write_task") {
  writeQueue = writeQueue.then(async () => {
    await task();
  }).catch((e) => {
    console.error(`Write queue task failed [${label}]:`, e.message);
  });
  return writeQueue;
}
async function writeFileAtomicAsync(targetPath, content) {
  const fsp = fs.promises;
  const tmpPath = `${targetPath}.tmp-${process.pid}-${Date.now()}`;
  await fsp.writeFile(tmpPath, content, "utf8");
  try {
    await fsp.rename(tmpPath, targetPath);
  } catch (e) {
    if (e && (e.code === "EEXIST" || e.code === "EPERM")) {
      try {
        await fsp.unlink(targetPath);
      } catch (_ignore) {
      }
      await fsp.rename(tmpPath, targetPath);
    } else {
      try {
        await fsp.unlink(tmpPath);
      } catch (_ignore) {
      }
      throw e;
    }
  }
}
function getOpenExtensionConnection(preferredBrowser = "") {
  const normalizedBrowser = normalizeBrowserName(preferredBrowser);
  const candidates = Array.from(extensionConnections.values()).filter((connection) => connection.socket.readyState === 1).filter((connection) => !normalizedBrowser || connection.browser === normalizedBrowser).sort((a, b) => b.connectedAt - a.connectedAt);
  return candidates[0] || null;
}
function getOpenExtensionSocket(preferredBrowser = "") {
  const connection = getOpenExtensionConnection(preferredBrowser);
  extensionSocket = connection?.socket || null;
  return extensionSocket;
}
function isExtensionConnected(preferredBrowser = "") {
  return !!getOpenExtensionSocket(preferredBrowser);
}
function normalizeBrowserName(value) {
  const normalized = String(value || "").trim().toLowerCase();
  if (normalized === "edge" || normalized === "microsoft-edge" || normalized === "msedge") return "edge";
  if (normalized === "chrome" || normalized === "google-chrome") return "chrome";
  return "";
}
function detectBrowserFromUserAgent(userAgent) {
  const value = String(userAgent || "");
  if (/\bEdg\//i.test(value)) return "edge";
  if (/\bChrome\//i.test(value) && !/\b(?:OPR|Edg)\//i.test(value)) return "chrome";
  return "";
}
function loadLastBrowserConnection() {
  try {
    if (!fs.existsSync(BROWSER_CONNECTION_PATH)) return null;
    const parsed = JSON.parse(fs.readFileSync(BROWSER_CONNECTION_PATH, "utf8") || "{}");
    const browser = normalizeBrowserName(parsed?.browser);
    if (!browser) return null;
    return {
      browser,
      detectedAt: Number(parsed.detectedAt || 0) || 0,
      profileId: normalizeProfileId(parsed.profileId),
      profileDisplayName: String(parsed.profileDisplayName || "").slice(0, 120),
      installationId: String(parsed.installationId || "").slice(0, 160),
      extensionVersion: String(parsed.extensionVersion || "").slice(0, 80)
    };
  } catch (e) {
    console.warn(`Failed to load last browser connection: ${e.message}`);
    return null;
  }
}
function normalizeProfileId(value) {
  const profileId = String(value || "").trim();
  return /^(Default|Profile [0-9]+)$/.test(profileId) ? profileId : "";
}
function persistLastBrowserConnection(browser, details = {}) {
  const normalized = normalizeBrowserName(browser);
  if (!normalized) return;
  lastBrowserConnection = {
    ...lastBrowserConnection || {},
    browser: normalized,
    detectedAt: Date.now(),
    profileId: normalizeProfileId(details.profileId) || lastBrowserConnection?.profileId || "",
    profileDisplayName: String(details.profileDisplayName || lastBrowserConnection?.profileDisplayName || "").slice(0, 120),
    installationId: String(details.installationId || lastBrowserConnection?.installationId || "").slice(0, 160),
    extensionVersion: String(details.extensionVersion || lastBrowserConnection?.extensionVersion || "").slice(0, 80)
  };
  try {
    ensureJobsDirReady();
    writeFileAtomic(BROWSER_CONNECTION_PATH, JSON.stringify(lastBrowserConnection));
  } catch (e) {
    console.warn(`Failed to persist last browser connection: ${e.message}`);
  }
}
function loadOnboardingState() {
  try {
    if (!fs.existsSync(ONBOARDING_STATE_PATH)) return {};
    return JSON.parse(fs.readFileSync(ONBOARDING_STATE_PATH, "utf8") || "{}");
  } catch (_e) {
    return {};
  }
}
function persistOnboardingState(update) {
  try {
    ensureJobsDirReady();
    const state = { ...loadOnboardingState(), ...update };
    writeFileAtomic(ONBOARDING_STATE_PATH, JSON.stringify(state));
    return state;
  } catch (e) {
    console.warn(`Failed to persist onboarding state: ${e.message}`);
    return null;
  }
}
function getExtensionStoreUrl(browser) {
  return normalizeBrowserName(browser) === "edge" ? EDGE_EXTENSION_STORE_URL : CHROME_EXTENSION_STORE_URL;
}
function openExternalUrl(url, browser = "") {
  if (process.platform === "darwin") {
    const appName = normalizeBrowserName(browser) === "edge" ? "Microsoft Edge" : "Google Chrome";
    return spawn("open", ["-a", appName, url], { detached: true, stdio: "ignore" });
  }
  if (process.platform === "win32") {
    const normalized2 = normalizeBrowserName(browser);
    const executable2 = normalized2 === "edge" ? "msedge.exe" : "chrome.exe";
    const browserPath = getWindowsBrowserExecutable(normalized2);
    if (browserPath) return spawn(browserPath, [url], { detached: true, windowsHide: true, stdio: "ignore" });
    return spawn("cmd.exe", ["/d", "/s", "/c", "start", "", executable2, url], { detached: true, windowsHide: true, stdio: "ignore" });
  }
  const normalized = normalizeBrowserName(browser);
  const executable = normalized === "edge" ? "microsoft-edge" : "google-chrome";
  return spawn(findFirstCommand([executable]) || "xdg-open", [url], { detached: true, stdio: "ignore" });
}
function getOnboardingUrl() {
  return `http://127.0.0.1:${HTTP_PORT}${ONBOARDING_PATH}`;
}
function openOnboardingPage(browser) {
  if (!normalizeBrowserName(browser)) return { opened: false, reason: "browser_unknown" };
  if (Date.now() - lastOnboardingPageOpenAt < 3e3) return { opened: false, reason: "cooldown" };
  try {
    const child = openExternalUrl(getOnboardingUrl(), browser);
    child.unref();
    lastOnboardingPageOpenAt = Date.now();
    traceBridgeEvent("onboarding_page_opened", { browser });
    return { opened: true, url: getOnboardingUrl() };
  } catch (e) {
    return { opened: false, reason: e.message };
  }
}
function maybeOpenOnboardingOnFirstStart() {
  if (!AUTO_OPEN_ONBOARDING_ON_FIRST_START || !AUTO_LAUNCH_BROWSER) {
    return { opened: false, reason: "disabled" };
  }
  const state = loadOnboardingState();
  if (state.onboardingAutoOpenedAt || state.completedAt) {
    return { opened: false, reason: "already_opened" };
  }
  const browser = getBrowserToLaunch();
  if (!browser) return { opened: false, reason: "browser_unknown" };
  const result = AUTO_LAUNCH_BROWSER_DRY_RUN ? { opened: true, url: getOnboardingUrl(), dryRun: true } : openOnboardingPage(browser);
  if (!result.opened) return result;
  const openedAt = Date.now();
  firstStartOnboardingOpenedAt = openedAt;
  persistOnboardingState({
    onboardingAutoOpenedAt: openedAt,
    onboardingAutoOpenedBrowser: browser,
    onboardingAutoOpenedUrl: getOnboardingUrl()
  });
  updateOnboardingRuntime({
    stage: isExtensionConnected(browser) ? "ready" : "idle",
    browser,
    onboardingAutoOpenedAt: openedAt
  });
  traceBridgeEvent("onboarding_auto_opened_on_first_start", {
    browser,
    url: getOnboardingUrl(),
    dryRun: !!result.dryRun
  });
  return { ...result, browser };
}
function escapeHtml(value) {
  return String(value || "").replace(/[&<>\"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
}
function renderOnboardingPage() {
  return `<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Gecho \xB7 \u6D4F\u89C8\u5668\u51C6\u5907\u4E2D\u5FC3</title><style>
:root{--ink:#171820;--muted:#747887;--line:#e6e7ed;--soft:#f7f8fb;--green:#19a86b;--cyan:#36d9ed;--violet:#7959f6}*{box-sizing:border-box}body{margin:0;background:radial-gradient(720px 420px at 76% -5%,#e8e5ff 0,rgba(232,229,255,0) 72%),#fff;color:var(--ink);font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC",sans-serif}.page{max-width:1120px;margin:0 auto;padding:28px 30px 64px}.nav{display:flex;align-items:center;justify-content:space-between;margin-bottom:64px}.brand{display:flex;align-items:center;gap:10px;font-size:18px;font-weight:760;letter-spacing:-.3px}.mark{position:relative;width:30px;height:30px;transform:rotate(-8deg)}.mark i{position:absolute;display:block;width:18px;height:12px;border-radius:4px 10px 4px 10px;background:linear-gradient(135deg,#45e5f7,#1588ee);box-shadow:0 3px 8px #33d9f866}.mark i:first-child{left:1px;top:5px;transform:rotate(-21deg)}.mark i:last-child{right:0;bottom:3px;transform:rotate(78deg);background:linear-gradient(135deg,#a25af7,#2e54ed)}.badge{display:flex;align-items:center;gap:7px;padding:8px 11px;border:1px solid var(--line);border-radius:999px;background:#ffffffb8;color:#565a67;font-size:12px}.pulse{width:7px;height:7px;border-radius:50%;background:#1f2028;box-shadow:0 0 0 0 rgba(31,32,40,.25);animation:pulse 1.8s infinite}@keyframes pulse{70%{box-shadow:0 0 0 7px transparent}100%{box-shadow:0 0 0 0 transparent}}.hero{display:grid;grid-template-columns:minmax(0,1.12fr) minmax(310px,.88fr);gap:42px;align-items:center}.eyebrow{color:#6c55e7;font-size:13px;font-weight:750;letter-spacing:.08em}.hero h1{max-width:630px;margin:16px 0 18px;font-size:50px;line-height:1.12;letter-spacing:-2.4px}.hero h1 em{font-style:normal;background:linear-gradient(105deg,#1b9de8,#7655f1);background-clip:text;-webkit-background-clip:text;color:transparent}.hero-copy{max-width:570px;margin:0;color:var(--muted);font-size:18px;line-height:1.75}.hero-actions{display:flex;align-items:center;gap:18px;margin-top:30px}.button{display:inline-flex;justify-content:center;align-items:center;min-height:48px;padding:0 20px;border:1px solid transparent;border-radius:12px;font:700 15px inherit;text-decoration:none;cursor:pointer;transition:transform .18s,box-shadow .18s}.button:hover{transform:translateY(-1px)}.button.primary{background:#1b1c23;color:#fff;box-shadow:0 10px 24px #25263126}.button.primary:hover{box-shadow:0 14px 28px #25263135}.button.ghost{padding:0;border:0;background:transparent;color:#555966}.button:disabled{opacity:.55;cursor:default;transform:none}.task-card{position:relative;overflow:hidden;padding:26px;border:1px solid var(--line);border-radius:22px;background:#ffffffde;box-shadow:0 20px 55px #26263a0e}.task-card:after{content:"";position:absolute;width:180px;height:180px;right:-95px;top:-96px;border-radius:50%;background:linear-gradient(135deg,#c9f4fa,#d9d0ff);filter:blur(1px)}.card-kicker{position:relative;z-index:1;color:#6f7380;font-size:13px;font-weight:700}.task-name{position:relative;z-index:1;margin:12px 0 20px;font-size:22px;font-weight:760;letter-spacing:-.6px}.task-rule{height:1px;background:var(--line);margin:0 -2px 19px}.live-status{display:flex;align-items:flex-start;gap:10px}.live-dot{width:9px;height:9px;margin-top:6px;border-radius:50%;background:#1d1e24;flex:0 0 auto}.live-copy strong{display:block;font-size:14px;margin-bottom:4px}.live-copy span{display:block;color:var(--muted);font-size:13px;line-height:1.55}.task-note{position:relative;z-index:1;margin:22px 0 0;padding:12px 13px;border-radius:10px;background:var(--soft);color:#696d7a;font-size:13px;line-height:1.55}.section{margin-top:76px}.section-title{margin:0 0 8px;font-size:25px;letter-spacing:-.8px}.section-lead{margin:0;color:var(--muted);font-size:15px;line-height:1.65}.progress{display:grid;grid-template-columns:repeat(3,1fr);gap:14px;margin-top:25px}.progress-card{position:relative;min-height:155px;padding:20px;border:1px solid var(--line);border-radius:17px;background:#fff}.progress-card:before{content:"";position:absolute;top:0;left:20px;right:20px;height:2px;border-radius:99px;background:#e7e8ed}.progress-card.active:before{background:linear-gradient(90deg,var(--cyan),var(--violet))}.progress-card.done:before{background:var(--green)}.step-top{display:flex;align-items:center;justify-content:space-between;color:#838793;font-size:12px;font-weight:700}.step-icon{display:grid;place-items:center;width:25px;height:25px;border-radius:50%;background:#eff0f4;color:#737784;font-size:13px}.active .step-icon{background:#e7e4ff;color:#644be7}.done .step-icon{background:#def5e9;color:#168652}.step-title{margin:17px 0 6px;font-size:16px;font-weight:740}.step-copy{color:var(--muted);font-size:13px;line-height:1.55}.benefits{display:grid;grid-template-columns:repeat(3,1fr);gap:14px;margin-top:25px}.benefit{padding:21px;border-radius:17px;background:var(--soft);border:1px solid #eff0f3}.benefit-num{color:#785bee;font-size:12px;font-weight:800;letter-spacing:.08em}.benefit h3{margin:14px 0 8px;font-size:16px}.benefit p{margin:0;color:var(--muted);font-size:13px;line-height:1.6}.support{display:flex;align-items:center;justify-content:space-between;gap:24px;margin-top:50px;padding:22px 24px;border:1px solid var(--line);border-radius:17px;background:#fff}.support strong{display:block;font-size:15px;margin-bottom:5px}.support span{color:var(--muted);font-size:13px;line-height:1.5}.support-links{display:flex;align-items:center;gap:17px;flex:0 0 auto}.text-link{border:0;padding:0;background:none;color:#4b4f5b;font:650 13px inherit;text-decoration:underline;text-underline-offset:3px;cursor:pointer}.privacy-strip{display:flex;align-items:flex-start;gap:14px;margin-top:18px;padding:20px 24px;border:1px solid #dfe4f3;border-radius:17px;background:linear-gradient(110deg,#f7f9ff,#fbfaff)}.privacy-icon{display:grid;place-items:center;width:28px;height:28px;flex:0 0 auto;border-radius:50%;background:#e4f7ef;color:#168652;font-size:15px;font-weight:800}.privacy-strip strong{display:block;margin-bottom:5px;font-size:15px}.privacy-strip span{color:var(--muted);font-size:13px;line-height:1.6}.site-footer{display:flex;align-items:center;justify-content:space-between;gap:24px;margin-top:24px;padding:24px 2px 0;border-top:1px solid var(--line);color:#7a7e8b}.footer-brand,.footer-links{display:flex;align-items:center;gap:14px}.footer-brand strong{color:#252631;font-size:15px}.footer-brand small{font-size:12px}.footer-links{gap:19px;font-size:12px}.footer-links .text-link{color:#6c7080;font-size:12px;text-decoration:none}.feedback{min-height:20px;margin:15px 0 0;color:#666b77;font-size:13px;text-align:left}@media(max-width:780px){.page{padding:22px 20px 48px}.nav{margin-bottom:46px}.hero{grid-template-columns:1fr;gap:30px}.hero h1{font-size:42px}.progress,.benefits{grid-template-columns:1fr}.section{margin-top:55px}.support{align-items:flex-start;flex-direction:column}.site-footer{align-items:flex-start;flex-direction:column;gap:16px}.hero-actions{align-items:flex-start;flex-direction:column;gap:13px}}@media(max-width:430px){.badge{display:none}.hero h1{font-size:36px;letter-spacing:-1.6px}.hero-copy{font-size:16px}.button.primary{width:100%}}</style></head>
<body><main class="page"><nav class="nav"><div class="brand"><span class="mark"><i></i><i></i></span><span>Gecho</span></div><div class="badge"><i class="pulse" id="pulse"></i><span id="nav-status">\u6D4F\u89C8\u5668\u51C6\u5907\u4E2D</span></div></nav><section class="hero"><div><div class="eyebrow">\u9996\u6B21\u4F7F\u7528 \xB7 \u6D4F\u89C8\u5668\u8FDE\u63A5</div><h1 id="title">\u8BA9 AI \u5728\u4F60\u7684<em>\u771F\u5B9E\u6D4F\u89C8\u5668</em>\u4E2D\u5B8C\u6210\u4EFB\u52A1</h1><p class="hero-copy" id="lead">\u5B89\u88C5 Gecho \u6269\u5C55\u540E\uFF0CAI \u5C06\u5728\u4F60\u5DF2\u767B\u5F55\u7684\u6D4F\u89C8\u5668\u73AF\u5883\u4E2D\u5B8C\u6210\u68C0\u7D22\u3001\u91C7\u96C6\u4E0E\u5206\u6790\u3002\u5F53\u524D\u4EFB\u52A1\u4F1A\u81EA\u52A8\u7EE7\u7EED\uFF0C\u65E0\u9700\u56DE\u5230 Trae \u518D\u6B21\u6267\u884C\u3002</p><div class="hero-actions"><a class="button primary" id="store" target="_blank" rel="noopener">\u5B89\u88C5 Gecho \u6269\u5C55</a><button class="button ghost" id="recheck" type="button">\u91CD\u65B0\u68C0\u6D4B\u8FDE\u63A5</button></div><p class="feedback" id="feedback" aria-live="polite"></p></div><aside class="task-card"><div class="card-kicker">\u5F53\u524D\u6B63\u5728\u51C6\u5907</div><div class="task-name" id="task-name">\u6D4F\u89C8\u5668\u81EA\u52A8\u5316\u4EFB\u52A1</div><div class="task-rule"></div><div class="live-status"><i class="live-dot" id="live-dot"></i><div class="live-copy"><strong id="status">\u6B63\u5728\u68C0\u6D4B Gecho \u6269\u5C55\u2026</strong><span id="status-detail">\u8BF7\u5728\u5F53\u524D\u6D4F\u89C8\u5668\u5B8C\u6210\u5B89\u88C5\uFF0C\u8FDE\u63A5\u6210\u529F\u540E\u4F1A\u81EA\u52A8\u7EE7\u7EED\u3002</span></div></div><p class="task-note" id="task-note">\u8BF7\u4F7F\u7528\u5B89\u88C5\u6269\u5C55\u7684\u540C\u4E00\u4E2A\u6D4F\u89C8\u5668 Profile\uFF1B\u5982\u9700\u767B\u5F55\u5E73\u53F0\uFF0C\u8BF7\u5148\u5728\u6D4F\u89C8\u5668\u4E2D\u5B8C\u6210\u3002</p></aside></section><section class="section"><h2 class="section-title">\u51C6\u5907\u597D\u540E\uFF0C\u4EFB\u52A1\u5C06\u81EA\u52A8\u7EE7\u7EED</h2><p class="section-lead">\u65E0\u9700\u624B\u52A8\u590D\u5236\u94FE\u63A5\u6216\u91CD\u65B0\u53D1\u8D77\u8BF7\u6C42\uFF0CBridge \u4F1A\u5728\u6269\u5C55\u8FDE\u63A5\u540E\u5B8C\u6210\u540E\u7EED\u6B65\u9AA4\u3002</p><div class="progress"><article class="progress-card" id="step-browser"><div class="step-top"><span>\u6B65\u9AA4 01</span><i class="step-icon">\u2713</i></div><h3 class="step-title">\u542F\u52A8\u6B63\u786E\u7684\u6D4F\u89C8\u5668</h3><p class="step-copy" id="browser-copy">\u6B63\u5728\u8BC6\u522B Chrome \u6216 Edge\u3002</p></article><article class="progress-card" id="step-extension"><div class="step-top"><span>\u6B65\u9AA4 02</span><i class="step-icon">\u2301</i></div><h3 class="step-title">\u5B89\u88C5\u5E76\u8FDE\u63A5\u6269\u5C55</h3><p class="step-copy">\u70B9\u51FB\u4E0A\u65B9\u5B89\u88C5\u6309\u94AE\uFF0C\u5728\u5B98\u65B9\u5546\u5E97\u786E\u8BA4\u201C\u6DFB\u52A0\u81F3 Chrome\u201D\u3002</p></article><article class="progress-card" id="step-task"><div class="step-top"><span>\u6B65\u9AA4 03</span><i class="step-icon">\u2192</i></div><h3 class="step-title">\u7EE7\u7EED\u5F53\u524D\u4EFB\u52A1</h3><p class="step-copy" id="task-copy">\u6269\u5C55\u5C31\u7EEA\u540E\u81EA\u52A8\u6253\u5F00\u4EFB\u52A1\u9875\u9762\u5E76\u6267\u884C\u3002</p></article></div></section><section class="section"><h2 class="section-title">Gecho \u5982\u4F55\u5E2E\u52A9\u4F60\u5DE5\u4F5C</h2><p class="section-lead">\u8FDE\u63A5\u7684\u662F\u4F60\u7684\u6D4F\u89C8\u5668\u73AF\u5883\uFF0C\u56E0\u6B64\u53EF\u4EE5\u5728\u4FDD\u7559\u767B\u5F55\u72B6\u6001\u4E0E\u4EBA\u5DE5\u63A7\u5236\u7684\u524D\u63D0\u4E0B\u6267\u884C\u4EFB\u52A1\u3002</p><div class="benefits"><article class="benefit"><div class="benefit-num">01 / \u6D4F\u89C8\u5668\u4E0A\u4E0B\u6587</div><h3>\u4FDD\u7559\u767B\u5F55\u72B6\u6001</h3><p>\u5728\u4F60\u81EA\u5DF1\u7684 Chrome \u6216 Edge Profile \u4E2D\u6267\u884C\uFF0C\u907F\u514D\u91CD\u590D\u767B\u5F55\u4E0E\u73AF\u5883\u4E22\u5931\u3002</p></article><article class="benefit"><div class="benefit-num">02 / \u81EA\u52A8\u6062\u590D</div><h3>\u4EFB\u52A1\u4E0D\u4E2D\u65AD</h3><p>\u9996\u6B21\u5B89\u88C5\u5B8C\u6210\u540E\uFF0C\u7B49\u5F85\u4E2D\u7684\u4EFB\u52A1\u4F1A\u81EA\u52A8\u6062\u590D\uFF0C\u65E0\u9700\u56DE\u5230\u5BF9\u8BDD\u91CD\u65B0\u53D1\u8D77\u3002</p></article><article class="benefit"><div class="benefit-num">03 / \u59CB\u7EC8\u53EF\u63A7</div><h3>\u9700\u8981\u65F6\u4EBA\u5DE5\u63A5\u7BA1</h3><p>\u767B\u5F55\u3001\u9A8C\u8BC1\u7801\u6216\u5E73\u53F0\u9A8C\u8BC1\u4ECD\u7531\u4F60\u5728\u6D4F\u89C8\u5668\u4E2D\u786E\u8BA4\uFF0C\u8FC7\u7A0B\u6E05\u6670\u53EF\u89C1\u3002</p></article></div></section><footer class="support"><div><strong>\u9700\u8981\u8FDB\u4E00\u6B65\u4E86\u89E3 Gecho\uFF1F</strong><span>\u53EF\u8BBF\u95EE\u5B98\u7F51\u4E86\u89E3\u4EA7\u54C1\u4E0E\u652F\u6301\u4FE1\u606F\uFF1B\u8FDE\u63A5\u95EE\u9898\u4E5F\u53EF\u5728\u6B64\u9875\u91CD\u65B0\u68C0\u6D4B\u3002</span></div><div class="support-links"><a class="text-link" id="website" target="_blank" rel="noopener" hidden>\u8BBF\u95EE\u5B98\u7F51</a><a class="text-link" id="tutorial" target="_blank" rel="noopener" hidden>\u4F7F\u7528\u6559\u7A0B</a></div></footer></main><script>const $=id=>document.getElementById(id);let state={};const taskNames={tiktok_search:'TikTok \u641C\u7D22\u4EFB\u52A1',tiktok_video_search:'TikTok \u89C6\u9891\u641C\u7D22\u4EFB\u52A1',amazon_search:'Amazon \u641C\u7D22\u4EFB\u52A1',x_search:'X \u641C\u7D22\u4EFB\u52A1',search:'\u5E73\u53F0\u641C\u7D22\u4EFB\u52A1'};function setLink(id,url){const el=$(id);el.hidden=!url;el.href=url||'#'}function setStep(id,mode){const el=$(id);el.classList.toggle('done',mode==='done');el.classList.toggle('active',mode==='active')}function taskName(action){return taskNames[action]||'\u6D4F\u89C8\u5668\u81EA\u52A8\u5316\u4EFB\u52A1'}function render(message=''){const ready=state.stage==='ready';const hasBrowser=!!state.browser;const waiting=state.stage==='waiting_user_install_or_enable'||state.stage==='extension_not_connected';$('task-name').textContent=taskName(state.action);$('status').textContent=state.message||'\u6B63\u5728\u68C0\u6D4B Gecho \u6269\u5C55\u2026';$('nav-status').textContent=ready?'\u6D4F\u89C8\u5668\u5DF2\u8FDE\u63A5':waiting?'\u7B49\u5F85\u6269\u5C55\u8FDE\u63A5':'\u6D4F\u89C8\u5668\u51C6\u5907\u4E2D';$('live-dot').style.background=ready?'#19a86b':'#1d1e24';$('pulse').style.background=ready?'#19a86b':'#1d1e24';$('title').innerHTML=ready?'\u6D4F\u89C8\u5668\u5DF2<em>\u51C6\u5907\u5C31\u7EEA</em>':'\u8BA9 AI \u5728\u4F60\u7684<em>\u771F\u5B9E\u6D4F\u89C8\u5668</em>\u4E2D\u5B8C\u6210\u4EFB\u52A1';$('lead').textContent=ready?'Gecho \u6269\u5C55\u5DF2\u8FDE\u63A5\u3002Bridge \u6B63\u5728\u6253\u5F00\u4EFB\u52A1\u9875\u9762\u5E76\u7EE7\u7EED\u5F53\u524D\u64CD\u4F5C\u3002':'\u5B89\u88C5 Gecho \u6269\u5C55\u540E\uFF0CAI \u5C06\u5728\u4F60\u5DF2\u767B\u5F55\u7684\u6D4F\u89C8\u5668\u73AF\u5883\u4E2D\u5B8C\u6210\u68C0\u7D22\u3001\u91C7\u96C6\u4E0E\u5206\u6790\u3002\u5F53\u524D\u4EFB\u52A1\u4F1A\u81EA\u52A8\u7EE7\u7EED\uFF0C\u65E0\u9700\u56DE\u5230 Trae \u518D\u6B21\u6267\u884C\u3002';$('status-detail').textContent=ready?'\u8FDE\u63A5\u5DF2\u786E\u8BA4\uFF0C\u5F53\u524D\u4EFB\u52A1\u5C06\u81EA\u52A8\u7EE7\u7EED\u3002':waiting?'\u8BF7\u5728\u5B98\u65B9\u5546\u5E97\u5B8C\u6210\u5B89\u88C5\uFF0C\u5E76\u4FDD\u6301\u6D4F\u89C8\u5668\u7A97\u53E3\u6253\u5F00\u3002':'Bridge \u6B63\u5728\u542F\u52A8\u6D4F\u89C8\u5668\u5E76\u68C0\u6D4B\u6269\u5C55\u3002';$('store').href=state.storeUrl||'#';$('store').style.pointerEvents=ready?'none':'auto';$('store').style.opacity=ready?'.55':'1';$('store').textContent=ready?'\u6269\u5C55\u5DF2\u8FDE\u63A5':'\u5B89\u88C5 Gecho \u6269\u5C55';$('browser-copy').textContent=hasBrowser?('\u5DF2\u9009\u62E9 '+state.browser.toUpperCase()+'\uFF0C\u8BF7\u4F7F\u7528\u6B64\u6D4F\u89C8\u5668\u5B8C\u6210\u5B89\u88C5\u3002'):'\u6B63\u5728\u8BC6\u522B Chrome \u6216 Edge\u3002';$('task-copy').textContent=ready?'\u6B63\u5728\u6253\u5F00\u4EFB\u52A1\u9875\u9762\u5E76\u7EE7\u7EED\u6267\u884C\u3002':'\u6269\u5C55\u5C31\u7EEA\u540E\u81EA\u52A8\u6253\u5F00\u4EFB\u52A1\u9875\u9762\u5E76\u6267\u884C\u3002';setStep('step-browser',hasBrowser?'done':'active');setStep('step-extension',ready?'done':'active');setStep('step-task',ready?'active':'');setLink('website',state.websiteUrl);setLink('tutorial',state.tutorialUrl);if(message)$('feedback').textContent=message}async function refresh(message=''){try{const r=await fetch('/onboarding/status');state=await r.json();render(message)}catch(_){$('feedback').textContent='\u6682\u65F6\u65E0\u6CD5\u8FDE\u63A5 Bridge\uFF0C\u8BF7\u4FDD\u6301\u6B64\u9875\u9762\u6253\u5F00\u540E\u91CD\u8BD5\u3002'}}$('store').onclick=()=>{$('feedback').textContent='\u5DF2\u6253\u5F00\u5B98\u65B9\u6269\u5C55\u5546\u5E97\uFF0C\u8BF7\u786E\u8BA4\u5B89\u88C5\u3002'};$('recheck').onclick=async()=>{const r=await fetch('/onboarding/recheck',{method:'POST'});const s=await r.json();refresh(s.extensionConnected?'\u68C0\u6D4B\u6210\u529F\uFF1A\u6269\u5C55\u5DF2\u8FDE\u63A5\u3002':'\u6682\u672A\u68C0\u6D4B\u5230\u6269\u5C55\uFF0C\u8BF7\u5B8C\u6210\u5B89\u88C5\u6216\u786E\u8BA4\u6269\u5C55\u5DF2\u542F\u7528\u3002')};refresh();setInterval(refresh,1500);</script></body></html>`;
}
function findFirstExistingPath(paths) {
  return paths.find((candidate) => {
    try {
      return !!candidate && fs.existsSync(candidate);
    } catch (_e) {
      return false;
    }
  }) || "";
}
function findFirstCommand(commands) {
  const pathEntries = String(process["env"].PATH || "").split(path.delimiter).filter(Boolean);
  const extensions = process.platform === "win32" ? String(process["env"].PATHEXT || ".EXE;.CMD;.BAT;.COM").split(";") : [""];
  for (const command of commands) {
    for (const entry of pathEntries) {
      for (const extension of extensions) {
        const executable = path.join(entry, process.platform === "win32" ? `${command}${extension}` : command);
        if (fs.existsSync(executable)) return executable;
      }
    }
  }
  return "";
}
function getWindowsBrowserExecutable(browser) {
  const normalized = normalizeBrowserName(browser);
  const executable = normalized === "edge" ? "msedge.exe" : "chrome.exe";
  const vendorPath = normalized === "edge" ? ["Microsoft", "Edge", "Application"] : ["Google", "Chrome", "Application"];
  const roots = [
    process["env"].LOCALAPPDATA,
    process["env"].PROGRAMFILES,
    process["env"]["PROGRAMFILES(X86)"]
  ].filter(Boolean);
  return findFirstExistingPath(roots.map((root) => path.join(root, ...vendorPath, executable)));
}
function isBrowserInstalled(browser) {
  const normalized = normalizeBrowserName(browser);
  if (!normalized) return false;
  if (process.platform === "darwin") {
    const appName = normalized === "edge" ? "Microsoft Edge.app" : "Google Chrome.app";
    return !!findFirstExistingPath([
      path.join("/Applications", appName),
      path.join("/System/Applications", appName)
    ]);
  }
  if (process.platform === "win32") {
    return !!getWindowsBrowserExecutable(normalized);
  }
  return !!findFirstCommand(
    normalized === "edge" ? ["microsoft-edge", "microsoft-edge-stable"] : ["google-chrome", "google-chrome-stable"]
  );
}
function getBrowserToLaunch() {
  const configured = normalizeBrowserName(process["env"].GECHO_BROWSER);
  if (configured) return configured;
  if (lastBrowserConnection?.browser) return lastBrowserConnection.browser;
  if (isBrowserInstalled("chrome")) return "chrome";
  if (isBrowserInstalled("edge")) return "edge";
  return "";
}
function getBrowserTargetUrl(action) {
  const normalizedAction = String(action || "").trim().toLowerCase();
  const platformHomeUrl = getCommerceHomeUrl(normalizedAction) || getCommunityHomeUrl(normalizedAction) || getWebsiteHomeUrl(normalizedAction) || getDiscoveryHomeUrl(normalizedAction);
  if (platformHomeUrl) return platformHomeUrl;
  if (normalizedAction.includes("tiktok") || normalizedAction === "search") {
    return "https://www.tiktok.com/";
  }
  if (normalizedAction.includes("amazon")) {
    return "https://www.amazon.com/";
  }
  if (normalizedAction.includes("x_") || normalizedAction === "x_search") {
    return "https://x.com/";
  }
  if (normalizedAction === "youtube_shorts_search") {
    return "https://www.youtube.com/";
  }
  if (normalizedAction === "facebook_reels_search") {
    return "https://www.facebook.com/";
  }
  return "about:blank";
}
function isBrowserRunning(browser) {
  const normalized = normalizeBrowserName(browser);
  if (!normalized) return false;
  try {
    if (process.platform === "darwin") {
      const executable2 = normalized === "edge" ? "/Microsoft Edge.app/Contents/MacOS/Microsoft Edge" : "/Google Chrome.app/Contents/MacOS/Google Chrome";
      return spawnSync("pgrep", ["-f", executable2], { stdio: "ignore" }).status === 0;
    }
    if (process.platform === "win32") {
      const executable2 = normalized === "edge" ? "msedge.exe" : "chrome.exe";
      const result = spawnSync("tasklist", ["/FI", `IMAGENAME eq ${executable2}`, "/NH"], { encoding: "utf8", windowsHide: true });
      return String(result.stdout || "").toLowerCase().includes(executable2);
    }
    const executable = normalized === "edge" ? "microsoft-edge" : "google-chrome";
    return spawnSync("pgrep", ["-f", executable], { stdio: "ignore" }).status === 0;
  } catch (_e) {
    return false;
  }
}
function getBrowserWindowCount(browser) {
  if (process.platform !== "darwin") return null;
  if (!isBrowserRunning(browser)) return 0;
  const appName = normalizeBrowserName(browser) === "edge" ? "Microsoft Edge" : "Google Chrome";
  try {
    const result = spawnSync("osascript", ["-e", `tell application "${appName}" to count windows`], { encoding: "utf8" });
    if (result.status !== 0) return null;
    const count = Number(String(result.stdout || "").trim());
    return Number.isFinite(count) ? count : null;
  } catch (_e) {
    return null;
  }
}
function retainBridgeOwnedBrowser(preferredSessionId = "", browser = "") {
  let session = preferredSessionId ? bridgeOwnedBrowserSessions.get(preferredSessionId) : null;
  if (!session && browser) {
    session = Array.from(bridgeOwnedBrowserSessions.values()).filter((candidate) => candidate.browser === browser).sort((a, b) => b.startedAt - a.startedAt)[0] || null;
  }
  if (!session) return "";
  if (session.closeTimer) {
    clearTimeout(session.closeTimer);
    session.closeTimer = null;
  }
  session.activeTaskCount += 1;
  return session.id;
}
function closeBrowserApplication(browser, closeMode = "application") {
  const normalized = normalizeBrowserName(browser);
  if (!normalized) return;
  if (process.platform === "darwin") {
    if (closeMode === "window") {
      const appName = normalized === "edge" ? "Microsoft Edge" : "Google Chrome";
      spawn("osascript", ["-e", `tell application "${appName}" to close front window`], { detached: true, stdio: "ignore" }).unref();
      return;
    }
    const executable2 = normalized === "edge" ? "/Microsoft Edge.app/Contents/MacOS/Microsoft Edge" : "/Google Chrome.app/Contents/MacOS/Google Chrome";
    spawn("pkill", ["-TERM", "-f", executable2], { detached: true, stdio: "ignore" }).unref();
    return;
  }
  if (process.platform === "win32") {
    const executable2 = normalized === "edge" ? "msedge.exe" : "chrome.exe";
    spawn("taskkill", ["/IM", executable2, "/T", "/F"], { detached: true, windowsHide: true, stdio: "ignore" }).unref();
    return;
  }
  const executable = normalized === "edge" ? "microsoft-edge" : "google-chrome";
  spawn("pkill", ["-TERM", "-f", executable], { detached: true, stdio: "ignore" }).unref();
}
function releaseBridgeOwnedBrowser(sessionId, reason) {
  const session = sessionId ? bridgeOwnedBrowserSessions.get(sessionId) : null;
  if (!session) return;
  session.activeTaskCount = Math.max(0, session.activeTaskCount - 1);
  if (!AUTO_CLOSE_LAUNCHED_BROWSER || session.activeTaskCount > 0 || session.closeTimer) return;
  traceBridgeEvent("bridge_browser_closing", { browser: session.browser, reason });
  session.closeTimer = setTimeout(() => {
    if (session.activeTaskCount === 0) {
      closeBrowserApplication(session.browser, session.closeMode);
      bridgeOwnedBrowserSessions.delete(session.id);
    }
  }, 300);
  session.closeTimer.unref?.();
}
function getBrowserLaunchSpec(browser, targetUrls = ["about:blank"]) {
  const normalized = normalizeBrowserName(browser);
  const appName = normalized === "edge" ? "Microsoft Edge" : "Google Chrome";
  const profileId = normalizeProfileId(lastBrowserConnection?.profileId);
  const profileArgs = profileId ? ["--profile-directory", profileId] : [];
  const urls = (Array.isArray(targetUrls) ? targetUrls : [targetUrls]).filter((url) => typeof url === "string" && /^(https?:|about:)/.test(url));
  const launchUrls = urls.length > 0 ? urls : ["about:blank"];
  if (!normalized) return null;
  if (process.platform === "darwin") {
    if (!profileId) {
      return {
        command: "open",
        args: ["-a", appName, ...launchUrls]
      };
    }
    return {
      command: "open",
      args: ["-a", appName, "--args", ...profileArgs, "--new-window", ...launchUrls]
    };
  }
  if (process.platform === "win32") {
    const browserPath = getWindowsBrowserExecutable(normalized);
    if (browserPath) {
      return {
        command: browserPath,
        args: [...profileArgs, "--new-window", ...launchUrls]
      };
    }
    const executable2 = normalized === "edge" ? "msedge" : "chrome";
    return {
      command: "cmd.exe",
      args: ["/d", "/s", "/c", "start", "", executable2, ...profileArgs, "--new-window", ...launchUrls]
    };
  }
  const executable = findFirstCommand(
    normalized === "edge" ? ["microsoft-edge", "microsoft-edge-stable"] : ["google-chrome", "google-chrome-stable"]
  ) || (normalized === "edge" ? "microsoft-edge" : "google-chrome");
  return {
    command: executable,
    args: [...profileArgs, "--new-window", ...launchUrls]
  };
}
async function launchBrowserForExtension(action, targetUrlsOverride = null) {
  if (!AUTO_LAUNCH_BROWSER) {
    return { attempted: false, launched: false, reason: "disabled" };
  }
  const browser = getBrowserToLaunch();
  const targetUrls = targetUrlsOverride || [getBrowserTargetUrl(action)];
  const spec = getBrowserLaunchSpec(browser, targetUrls);
  if (!spec) {
    return { attempted: false, launched: false, reason: "browser_unknown" };
  }
  if (browserLaunchPromise) return browserLaunchPromise;
  if (Date.now() - lastBrowserLaunchAt < AUTO_LAUNCH_BROWSER_COOLDOWN_MS) {
    return { attempted: false, launched: false, browser, reason: "cooldown" };
  }
  lastBrowserLaunchAt = Date.now();
  const browserWasRunning = isBrowserRunning(browser);
  const browserWindowCount = getBrowserWindowCount(browser);
  const requestedOnboarding = targetUrls.includes(getOnboardingUrl());
  if (requestedOnboarding && browserWasRunning && firstStartOnboardingOpenedAt && Date.now() - firstStartOnboardingOpenedAt < 10 * 60 * 1e3) {
    traceBridgeEvent("onboarding_page_reused_for_action", { browser, url: getOnboardingUrl() });
    return { attempted: true, launched: true, browser, targetUrls, browserWasRunning, browserWindowCount, reusedExistingOnboarding: true };
  }
  browserLaunchPromise = new Promise((resolve) => {
    if (AUTO_LAUNCH_BROWSER_DRY_RUN) {
      console.log(`\u{1F9EA} Browser launch dry run: ${browser}`);
      resolve({ attempted: true, launched: true, browser, targetUrls, browserWasRunning, dryRun: true });
      return;
    }
    let child;
    try {
      child = spawn(spec.command, spec.args, {
        // A detached Windows process starts in a separate process group. That
        // extra isolation is not needed for a GUI browser after unref(), and
        // can prevent an extension service worker from reconnecting when the
        // bridge itself was started by a desktop MCP host.
        detached: process.platform !== "win32",
        stdio: "ignore",
        windowsHide: true
      });
    } catch (e) {
      resolve({ attempted: true, launched: false, browser, reason: e.message });
      return;
    }
    child.once("error", (e) => {
      resolve({ attempted: true, launched: false, browser, reason: e.message });
    });
    child.once("spawn", () => {
      child.unref();
      console.log(`\u{1F310} Started ${browser} while waiting for the extension connection (${targetUrls.join(", ")})`);
      let bridgeBrowserSessionId = "";
      const ownsLaunchedWindow = process.platform === "darwin" ? browserWindowCount === 0 : !browserWasRunning;
      if (ownsLaunchedWindow) {
        const session = {
          id: `bridge-browser-${Date.now()}-${bridgeBrowserSessionCounter++}`,
          browser,
          activeTaskCount: 0,
          startedAt: Date.now(),
          closeMode: process.platform === "darwin" ? "window" : "application",
          closeTimer: null
        };
        bridgeOwnedBrowserSessions.set(session.id, session);
        bridgeBrowserSessionId = session.id;
      }
      resolve({ attempted: true, launched: true, browser, targetUrls, browserWasRunning, browserWindowCount, bridgeBrowserSessionId });
    });
  });
  try {
    return await browserLaunchPromise;
  } finally {
    browserLaunchPromise = null;
  }
}
function waitForExtensionConnection(timeoutMs = EXTENSION_CONNECT_TIMEOUT_MS, preferredBrowser = "") {
  return new Promise((resolve) => {
    if (isExtensionConnected(preferredBrowser)) return resolve(true);
    let waited = 0;
    const checkTimer = setInterval(() => {
      waited += EXTENSION_CONNECT_POLL_MS;
      if (isExtensionConnected(preferredBrowser)) {
        clearInterval(checkTimer);
        resolve(true);
      } else if (waited >= timeoutMs) {
        clearInterval(checkTimer);
        resolve(false);
      }
    }, EXTENSION_CONNECT_POLL_MS);
  });
}
async function waitForExtensionReadyGracePeriod(preferredBrowser = "") {
  const remainingMs = Math.max(0, EXTENSION_READY_GRACE_MS - (Date.now() - lastExtensionConnectedAt));
  if (remainingMs === 0) return isExtensionConnected(preferredBrowser);
  traceBridgeEvent("extension_ready_grace_wait_started", { remainingMs });
  await new Promise((resolve) => setTimeout(resolve, remainingMs));
  const connected = isExtensionConnected(preferredBrowser);
  traceBridgeEvent("extension_ready_grace_wait_finished", { connected });
  return connected;
}
async function ensureExtensionConnection(action) {
  const preferredBrowser = getBrowserToLaunch();
  const existingConnection = getOpenExtensionConnection(preferredBrowser);
  if (existingConnection) {
    updateOnboardingRuntime({ stage: "ready", action, browser: existingConnection.browser });
    traceBridgeEvent("extension_already_connected", { action });
    return { connected: true, socket: existingConnection.socket, browser: existingConnection.browser, launch: { attempted: false, launched: false, reason: "already_connected" } };
  }
  traceBridgeEvent("extension_connection_wait_started", { action });
  const browserToLaunch = preferredBrowser;
  const initialTargetUrls = [getOnboardingUrl()];
  const launch = await launchBrowserForExtension(action, initialTargetUrls);
  let onboarding = null;
  let phase = "browser_starting";
  updateOnboardingRuntime({ stage: "browser_starting", action, browser: launch.browser || browserToLaunch });
  console.log(
    `\u23F3 Extension not connected yet. Waiting up to ${EXTENSION_RECONNECT_PROBE_TIMEOUT_MS / 1e3}s (action: ${action}, browser: ${launch.browser || "unknown"})`
  );
  let connected = await waitForExtensionConnection(Math.min(EXTENSION_CONNECT_TIMEOUT_MS, EXTENSION_RECONNECT_PROBE_TIMEOUT_MS), launch.browser);
  if (!connected && launch.browser) {
    phase = "waiting_user_install_or_enable";
    onboarding = { opened: false, url: getExtensionStoreUrl(launch.browser), reason: "user_action_required" };
    if (!launch.launched) openOnboardingPage(launch.browser);
    updateOnboardingRuntime({
      stage: "waiting_user_install_or_enable",
      action,
      browser: launch.browser,
      storeUrl: onboarding.url,
      onboardingUrl: getOnboardingUrl()
    });
    console.log(
      `\u{1F9E9} Extension not connected. Onboarding is open; waiting up to ${EXTENSION_ONBOARDING_TIMEOUT_MS / 1e3}s for installation or enablement.`
    );
    traceBridgeEvent("extension_onboarding_wait_started", {
      action,
      browser: launch.browser,
      storeUrl: onboarding.url,
      onboardingUrl: getOnboardingUrl(),
      timeoutMs: EXTENSION_ONBOARDING_TIMEOUT_MS
    });
    connected = await waitForExtensionConnection(EXTENSION_ONBOARDING_TIMEOUT_MS, launch.browser);
  }
  const ready = connected && await waitForExtensionReadyGracePeriod(launch.browser);
  const selectedConnection = ready ? getOpenExtensionConnection(launch.browser) : null;
  if (ready) {
    persistOnboardingState({ completedAt: Date.now(), completedBrowser: lastBrowserConnection?.browser || launch.browser || "" });
    phase = "ready";
    const browser = selectedConnection?.browser || launch.browser;
    const taskTargetUrl = getBrowserTargetUrl(action);
    traceBridgeEvent("task_page_delegated_to_extension", { action, browser, expectedUrl: taskTargetUrl });
    updateOnboardingRuntime({ stage: "ready", action, browser, taskTargetUrl });
  } else if (!launch.browser) {
    phase = "browser_not_found";
    updateOnboardingRuntime({ stage: "extension_not_connected", action, browser: "" });
  } else {
    phase = "extension_not_connected";
    updateOnboardingRuntime({ stage: "extension_not_connected", action, browser: launch.browser });
  }
  traceBridgeEvent("extension_connection_wait_finished", {
    action,
    connected: ready,
    phase,
    browser: launch.browser || "",
    launchReason: launch.reason || ""
  });
  return { connected: ready && !!selectedConnection, socket: selectedConnection?.socket || null, browser: selectedConnection?.browser || launch.browser || "", launch, onboarding, phase };
}
function extensionConnectionError(connection) {
  const launch = connection?.launch || {};
  const details = [];
  if (launch.reason === "browser_unknown") {
    details.push("Bridge has not identified a browser yet. Open Edge or Chrome with the Gecho extension once, then retry.");
  } else if (launch.reason === "disabled") {
    details.push("Automatic browser launch is disabled (GECHO_AUTO_LAUNCH_BROWSER=0).");
  } else if (launch.reason === "cooldown") {
    details.push(`${launch.browser} was started recently; it did not reconnect in time.`);
  } else if (launch.attempted && !launch.launched) {
    details.push(`Failed to start ${launch.browser || "the saved browser"}: ${launch.reason || "unknown error"}`);
  } else if (launch.attempted) {
    details.push(`${launch.browser} was started, but its extension did not connect in time.`);
  }
  if (connection?.phase === "waiting_user_install_or_enable") {
    details.push("The browser is open and Bridge waited for installation or enablement, but the extension did not reconnect.");
  }
  if (rejectedExtensionOrigin) {
    details.push(`Another extension was refused: ${rejectedExtensionOrigin}. If it is your own development build of Gecho, run: gecho-bridge-server allow-extension ${rejectedExtensionOrigin.slice("chrome-extension://".length)}`);
  }
  if (connection?.onboarding?.url) {
    details.push(`Install or enable the Gecho extension here: ${connection.onboarding.url}`);
  }
  return [
    "Extension not connected.",
    ...details,
    "Check that the Gecho extension is installed, enabled, and signed in for that browser profile."
  ].join(" ");
}
lastBrowserConnection = loadLastBrowserConnection();
function sanitizeJobForDisk(job = {}) {
  const copy = { ...job };
  delete copy.data;
  return copy;
}
function saveJobDetailToDisk(jobId, job) {
  try {
    if (!jobId || !job) return;
    ensureJobDetailsDirReady();
    const detailPath = getJobDetailPath(jobId);
    enqueueWrite(
      async () => {
        await writeFileAtomicAsync(detailPath, JSON.stringify(sanitizeJobForDisk(job)));
      },
      `persist_job_detail:${jobId}`
    );
  } catch (e) {
    console.error(`Failed to persist async job detail [${jobId}]:`, e.message);
  }
}
function deleteJobArtifacts(jobId) {
  const detailPath = getJobDetailPath(jobId);
  enqueueWrite(
    async () => {
      try {
        await fs.promises.unlink(detailPath);
      } catch (_e) {
      }
    },
    `delete_job_detail:${jobId}`
  );
}
function runJobCleanup() {
  try {
    const now = Date.now();
    const entries = Array.from(asyncJobs.entries());
    const isExpired = (job) => {
      const ts = Number(job?.lastUpdateAt || job?.completedAt || job?.createdAt || 0);
      return ts > 0 && now - ts > JOB_TTL_MS;
    };
    const isRunning = (job) => String(job?.status || "") === "running";
    for (const [jobId, job] of entries) {
      if (!isRunning(job) && isExpired(job)) {
        asyncJobs.delete(jobId);
        deleteJobArtifacts(jobId);
      }
    }
    if (asyncJobs.size > MAX_PERSISTED_JOBS) {
      const sorted = Array.from(asyncJobs.entries()).sort((a, b) => {
        const at = Number(a[1]?.lastUpdateAt || a[1]?.createdAt || 0);
        const bt = Number(b[1]?.lastUpdateAt || b[1]?.createdAt || 0);
        return at - bt;
      });
      let needDrop = asyncJobs.size - MAX_PERSISTED_JOBS;
      for (const [jobId, job] of sorted) {
        if (needDrop <= 0) break;
        if (isRunning(job)) continue;
        asyncJobs.delete(jobId);
        deleteJobArtifacts(jobId);
        needDrop--;
      }
    }
    for (const [requestId, ref] of Array.from(requestIndex.entries())) {
      if (!ref?.jobId || !asyncJobs.has(ref.jobId)) {
        requestIndex.delete(requestId);
      }
    }
    schedulePersistAsyncJobs();
    schedulePersistRequestIndex();
  } catch (e) {
    console.error("Job cleanup failed:", e.message);
  }
}
function loadJobDetailFromDisk(jobId) {
  try {
    if (!jobId) return null;
    const detailPath = getJobDetailPath(jobId);
    if (!fs.existsSync(detailPath)) return null;
    const raw = fs.readFileSync(detailPath, "utf8");
    return JSON.parse(raw || "{}");
  } catch (e) {
    console.error(`Failed to load async job detail [${jobId}] from disk:`, e.message);
    return null;
  }
}
function saveAsyncJobsToDiskNow() {
  try {
    ensureJobsDirReady();
    const payload = {
      savedAt: Date.now(),
      jobIds: Array.from(asyncJobs.keys())
    };
    enqueueWrite(
      async () => {
        await writeFileAtomicAsync(JOBS_STORE_PATH, JSON.stringify(payload));
      },
      "persist_job_ids"
    );
  } catch (e) {
    console.error("Failed to persist async jobs:", e.message);
  }
}
function saveRequestIndexToDiskNow() {
  try {
    ensureJobsDirReady();
    const payload = {
      savedAt: Date.now(),
      requests: Object.fromEntries(requestIndex)
    };
    enqueueWrite(
      async () => {
        await writeFileAtomicAsync(REQUEST_INDEX_PATH, JSON.stringify(payload));
      },
      "persist_request_index"
    );
  } catch (e) {
    console.error("Failed to persist request index:", e.message);
  }
}
function schedulePersistAsyncJobs() {
  if (persistJobsTimer) return;
  persistJobsTimer = setTimeout(() => {
    persistJobsTimer = null;
    saveAsyncJobsToDiskNow();
  }, 250);
}
function schedulePersistRequestIndex() {
  if (persistRequestIndexTimer) return;
  persistRequestIndexTimer = setTimeout(() => {
    persistRequestIndexTimer = null;
    saveRequestIndexToDiskNow();
  }, 250);
}
function loadAsyncJobsFromDisk() {
  let raw = "";
  try {
    if (!fs.existsSync(JOBS_STORE_PATH)) return;
    raw = fs.readFileSync(JOBS_STORE_PATH, "utf8");
    const parsed = JSON.parse(raw || "{}");
    const jobIds = Array.isArray(parsed.jobIds) ? parsed.jobIds : [];
    for (const jobId of jobIds) {
      const detail = loadJobDetailFromDisk(jobId);
      if (detail && typeof detail === "object") {
        asyncJobs.set(jobId, detail);
      } else {
        asyncJobs.set(jobId, {
          status: "error",
          stage: "restored_from_jobid_only",
          jobId,
          restoredAt: Date.now(),
          error: "Job restored from disk by jobId only; detailed metadata not found."
        });
      }
    }
    const legacyJobs = parsed.jobs && typeof parsed.jobs === "object" ? parsed.jobs : {};
    for (const [jobId, job] of Object.entries(legacyJobs)) {
      if (!asyncJobs.has(jobId)) {
        asyncJobs.set(jobId, job);
      }
    }
    console.log(`\u267B\uFE0F Restored async jobs from disk: ${asyncJobs.size}`);
  } catch (e) {
    console.error("Failed to load async jobs from disk:", e.message);
    try {
      if (raw && fs.existsSync(JOBS_STORE_PATH)) {
        ensureJobsDirReady();
        const backupPath = path.join(JOBS_DIR, `.async_jobs.corrupt-${Date.now()}.json`);
        fs.renameSync(JOBS_STORE_PATH, backupPath);
        console.error(`Corrupted async jobs file moved to: ${backupPath}`);
      }
    } catch (backupErr) {
      console.error("Failed to backup corrupted async jobs file:", backupErr.message);
    }
  }
}
function failInterruptedBatches() {
  for (const [jobId, job] of asyncJobs) {
    if (job?.action !== "batch_collect" || job.status !== "running") continue;
    updateJob(jobId, {
      status: "error",
      stage: "interrupted",
      error: `The Bridge restarted during this batch (${job.stage}). Finished targets, if any, are saved in ${job.anticipatedSavePath}.`
    });
  }
}
function loadRequestIndexFromDisk() {
  try {
    if (!fs.existsSync(REQUEST_INDEX_PATH)) return;
    const raw = fs.readFileSync(REQUEST_INDEX_PATH, "utf8");
    const parsed = JSON.parse(raw || "{}");
    const requests = parsed.requests && typeof parsed.requests === "object" ? parsed.requests : {};
    for (const [requestId, ref] of Object.entries(requests)) {
      if (ref && typeof ref === "object" && ref.jobId) {
        requestIndex.set(requestId, ref);
      }
    }
    console.log(`\u267B\uFE0F Restored request index from disk: ${requestIndex.size}`);
  } catch (e) {
    console.error("Failed to load request index from disk:", e.message);
  }
}
function checkJobsStoreWritable() {
  try {
    ensureJobsDirReady();
    const probePath = path.join(JOBS_DIR, `.jobs_write_probe_${process.pid}`);
    fs.writeFileSync(probePath, "ok", "utf8");
    fs.unlinkSync(probePath);
  } catch (e) {
    console.error(`Jobs store is not writable: ${JOBS_DIR}`);
    console.error(`Reason: ${e.message}`);
  }
}
function getJobFromDisk(jobId) {
  try {
    if (!jobId || !fs.existsSync(JOBS_STORE_PATH)) return null;
    const detail = loadJobDetailFromDisk(jobId);
    if (detail && typeof detail === "object") {
      return detail;
    }
    const raw = fs.readFileSync(JOBS_STORE_PATH, "utf8");
    const parsed = JSON.parse(raw || "{}");
    const jobIds = Array.isArray(parsed.jobIds) ? parsed.jobIds : [];
    if (jobIds.includes(jobId)) {
      return {
        status: "error",
        stage: "restored_from_jobid_only",
        jobId,
        restoredAt: Date.now(),
        error: "Job restored from disk by jobId only; detailed metadata not found."
      };
    }
    const jobs = parsed.jobs && typeof parsed.jobs === "object" ? parsed.jobs : {};
    return jobs[jobId] || null;
  } catch (e) {
    console.error("Failed to read job from disk:", e.message);
    return null;
  }
}
function toSafeFileName(name) {
  const value = String(name || "").trim();
  const replaced = value.replace(/[<>:"/\\|?*\u0000-\u001F]/g, "_").replace(/[. ]+$/g, "").slice(0, 80);
  const fallback = `query_${Date.now()}`;
  const candidate = replaced || fallback;
  const upper = candidate.toUpperCase();
  const reserved = /* @__PURE__ */ new Set([
    "CON",
    "PRN",
    "AUX",
    "NUL",
    "COM1",
    "COM2",
    "COM3",
    "COM4",
    "COM5",
    "COM6",
    "COM7",
    "COM8",
    "COM9",
    "LPT1",
    "LPT2",
    "LPT3",
    "LPT4",
    "LPT5",
    "LPT6",
    "LPT7",
    "LPT8",
    "LPT9"
  ]);
  return reserved.has(upper) ? `${candidate}_` : candidate;
}
function updateJob(jobId, patch) {
  const prev = asyncJobs.get(jobId) || {};
  const next = { ...prev, ...patch, lastUpdateAt: Date.now() };
  asyncJobs.set(jobId, next);
  saveJobDetailToDisk(jobId, next);
  schedulePersistAsyncJobs();
  return next;
}
function appendJobEvent(jobId, message, extra = {}) {
  const prev = asyncJobs.get(jobId) || {};
  const events = Array.isArray(prev.events) ? prev.events.slice(-14) : [];
  events.push({ at: Date.now(), message, ...extra });
  const next = { ...prev, events, lastUpdateAt: Date.now() };
  asyncJobs.set(jobId, next);
  saveJobDetailToDisk(jobId, next);
  schedulePersistAsyncJobs();
}
function parseJobIdAndAttemptFromRequestId(requestId) {
  const value = String(requestId || "");
  const idx = value.lastIndexOf(":a");
  if (idx <= 0) return { jobId: "", attempt: 0 };
  const jobId = value.slice(0, idx);
  const attempt = Number(value.slice(idx + 2)) || 0;
  return { jobId, attempt };
}
function resultFileName(action, params) {
  return buildResultFileName(action, params, toSafeFileName);
}
async function keepHistory(action, params, { data, meta }) {
  try {
    return await saveResultHistory({ dataDir: JOBS_DIR, fileName: resultFileName(action, params), action, params, data, meta });
  } catch (error) {
    traceBridgeEvent("history_write_failed", { action, error: error.message });
    return "";
  }
}
function getTargetSavePathFromJob(job) {
  if (!job || typeof job !== "object") return "";
  if (job.anticipatedSavePath) return String(job.anticipatedSavePath);
  const action = String(job.action || "result");
  const query = String(job.query || action);
  const safeName = toSafeFileName(query);
  const prefix = query ? `${toSafeFileName(action)}_` : "";
  return path.join(JOBS_DIR, `${prefix}${safeName}_results.json`);
}
function finalizeAsyncJobResult(jobId, result, attempt = 0) {
  let job = asyncJobs.get(jobId);
  if (!job) {
    job = getJobFromDisk(jobId);
    if (job) asyncJobs.set(jobId, job);
  }
  if (!job) return;
  appendJobEvent(jobId, "attempt_result_received", { attempt });
  const actionResult = normalizeActionResult(result);
  const resultData = actionResult.data;
  const resultMetadata = getActionResultMetadata(actionResult);
  const hardFailure = isHardActionResultFailure(actionResult);
  const completeWith = (savePath = "", saveWarning = "", historyPath = "") => {
    if (hardFailure) {
      const error = actionResult.errorMessage || actionResult.errorCode || "Plugin action failed";
      updateJob(jobId, {
        status: "error",
        stage: "business_error",
        error,
        ...resultMetadata
      });
      appendJobEvent(jobId, "job_error", {
        error: String(error),
        errorCode: actionResult.errorCode || ""
      });
    } else if (Array.isArray(resultData)) {
      updateJob(jobId, {
        status: "completed",
        stage: "completed",
        data: resultData,
        savePath,
        saveWarning,
        historyPath,
        completedAt: Date.now(),
        ...resultMetadata
      });
      appendJobEvent(jobId, "job_completed", { count: resultData.length, savePath: savePath || "" });
    } else if (resultData && typeof resultData === "object" && resultData.error) {
      updateJob(jobId, {
        status: "error",
        stage: "business_error",
        error: resultData.error,
        ...resultMetadata
      });
      appendJobEvent(jobId, "job_error", { error: String(resultData.error) });
    } else {
      updateJob(jobId, {
        status: "error",
        stage: "invalid_result",
        error: "Plugin returned non-array result for async insight",
        ...resultMetadata
      });
      appendJobEvent(jobId, "job_error", { error: "non_array_result" });
    }
  };
  if (!hardFailure && Array.isArray(resultData) && resultData.length > 0) {
    const fixedPath = getTargetSavePathFromJob(job);
    enqueueWrite(
      async () => {
        const historyPath = await keepHistory(String(job.action || "result"), job.params || { query: job.query }, actionResult);
        try {
          await fs.promises.mkdir(path.dirname(fixedPath), { recursive: true });
          await fs.promises.writeFile(fixedPath, JSON.stringify(resultData, null, 2), "utf8");
          completeWith(fixedPath, job.saveWarning || "", historyPath);
        } catch (e) {
          completeWith("", e.message || "failed_to_write_result_file", historyPath);
        }
      },
      `write_result_file:${jobId}`
    );
    return;
  }
  completeWith("", "");
}
function resolveJobRefByRequestId(requestId) {
  if (!requestId) return { jobId: "", attempt: 0 };
  const persistedRef = requestIndex.get(requestId);
  if (persistedRef?.jobId) {
    return {
      jobId: String(persistedRef.jobId),
      attempt: Number(persistedRef.attempt || 0)
    };
  }
  return parseJobIdAndAttemptFromRequestId(requestId);
}
function getServiceSourceMtimeMs() {
  try {
    return Math.floor(fs.statSync(__filename).mtimeMs);
  } catch (_e) {
    return 0;
  }
}
function getScheduledApiAllowedOrigins() {
  const origins = /* @__PURE__ */ new Set();
  try {
    origins.add(new URL(GECHO_WEBSITE_URL).origin);
  } catch (_e) {
    origins.add("https://gecho.ai");
  }
  const configured = String(process["env"].GECHO_SCHEDULED_ALLOWED_ORIGINS || "");
  for (const origin of configured.split(",").map((value) => value.trim()).filter(Boolean)) {
    origins.add(origin.replace(/\/$/, ""));
  }
  if (process["env"].GECHO_SCHEDULED_ALLOW_LOCALHOST === "1") {
    origins.add("http://localhost:3000");
    origins.add("http://127.0.0.1:3000");
  }
  return origins;
}
function getScheduledApiToken(req) {
  const authorization = String(req.headers.authorization || "");
  if (/^Bearer\s+/i.test(authorization)) return authorization.replace(/^Bearer\s+/i, "").trim();
  return String(req.headers["x-gecho-bridge-token"] || "").trim();
}
function isScheduledApiAuthorized(req) {
  const expectedToken = String(process["env"].GECHO_BRIDGE_API_TOKEN || "").trim();
  if (expectedToken && getScheduledApiToken(req) !== expectedToken) return false;
  return true;
}
var isScheduledPath = (pathname) => pathname === "/scheduled-jobs" || pathname.startsWith("/scheduled-jobs/");
var isWebsitePath = (pathname) => pathname === "/ping" || isScheduledPath(pathname);
function rejectLocalRequest(req) {
  return rejectHttpRequest(req, {
    pathname: String(req.url || "").split("?")[0],
    port: HTTP_PORT,
    websiteOrigins: getScheduledApiAllowedOrigins(),
    isWebsitePath,
    // 引导页可能从其他页面点进来。
    isPublicPage: (pathname) => pathname === ONBOARDING_PATH
  });
}
function applyScheduledApiCors(req, res) {
  const origin = requestOrigin(req);
  if (origin && getScheduledApiAllowedOrigins().has(origin)) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
    res.setHeader("Access-Control-Allow-Methods", "GET,POST,PATCH,PUT,DELETE,OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Gecho-Bridge-Token");
  }
}
function readJsonBody(req, maxBytes = 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size <= maxBytes) chunks.push(chunk);
    });
    req.on("end", () => {
      if (size > maxBytes) {
        const error = new Error("Request body is too large");
        error.code = "REQUEST_BODY_TOO_LARGE";
        return reject(error);
      }
      const body = Buffer.concat(chunks).toString("utf8");
      if (!body.trim()) return resolve({});
      try {
        resolve(JSON.parse(body));
      } catch (_error) {
        const error = new Error("Request body must be valid JSON");
        error.code = "INVALID_JSON";
        reject(error);
      }
    });
    req.on("error", reject);
  });
}
var BODY_ERROR_STATUS = { REQUEST_BODY_TOO_LARGE: 413, INVALID_JSON: 400 };
function sendJson(res, payload, statusCode = 200) {
  res.statusCode = statusCode;
  return res.end(JSON.stringify(payload));
}
function requireScheduledApiAccess(req, res) {
  if (isScheduledApiAuthorized(req)) return true;
  sendJson(res, {
    error: "Scheduled task API access is not allowed for this origin or token"
  }, 403);
  return false;
}
function resolveMissingActionResultRequestId(parsed) {
  const embeddedRequestId = String(
    parsed?.data?.requestId || parsed?.data?.jobId || parsed?.data?.activeRequestId || ""
  );
  if (embeddedRequestId && (pendingRequests.has(embeddedRequestId) || resolveJobRefByRequestId(embeddedRequestId).jobId)) {
    return embeddedRequestId;
  }
  if (lastDispatchedRequestId && pendingRequests.has(lastDispatchedRequestId)) {
    return lastDispatchedRequestId;
  }
  const pendingEntries = Array.from(pendingRequests.entries());
  if (pendingEntries.length === 1) {
    return pendingEntries[0][0];
  }
  const asyncEntries = pendingEntries.filter(([, pending]) => pending?.jobId);
  if (asyncEntries.length === 1) {
    return asyncEntries[0][0];
  }
  const insightEntries = pendingEntries.filter(([, pending]) => pending?.action === "tiktok_insight");
  if (insightEntries.length === 1) {
    return insightEntries[0][0];
  }
  const newestPending = pendingEntries.filter(([, pending]) => Number(pending?.startedAt || 0) > 0).sort((a, b) => Number(b[1]?.startedAt || 0) - Number(a[1]?.startedAt || 0))[0];
  if (newestPending) {
    return newestPending[0];
  }
  if (lastDispatchedRequestId) {
    const lastRef = resolveJobRefByRequestId(lastDispatchedRequestId);
    if (lastRef.jobId) {
      return lastDispatchedRequestId;
    }
  }
  return "";
}
function resolveActionResultByRequestId(requestId, result, sourceLabel) {
  const pending = pendingRequests.get(requestId);
  if (pending) {
    clearTimeout(pending.timeoutId);
    pending.resolve(result);
    pendingRequests.delete(requestId);
    return true;
  }
  const parsedRef = resolveJobRefByRequestId(requestId);
  if (parsedRef.jobId) {
    console.warn(`WARN action_result ${sourceLabel} recovered by request ref: requestId=${requestId}, jobId=${parsedRef.jobId}`);
    finalizeAsyncJobResult(parsedRef.jobId, result, parsedRef.attempt);
    return true;
  }
  return false;
}
function hydrateJobWithDataFromFile(job) {
  if (!job || typeof job !== "object") return job;
  if (Array.isArray(job.data)) return job;
  if (job.status !== "completed" || !job.savePath) return job;
  try {
    if (!fs.existsSync(job.savePath)) return job;
    const raw = fs.readFileSync(job.savePath, "utf8");
    const data = JSON.parse(raw || "[]");
    if (!Array.isArray(data)) return job;
    return { ...job, data };
  } catch (_e) {
    return job;
  }
}
async function traceExtensionConnection(action, requestId) {
  const start = Date.now();
  traceBridgeEvent("connection_check", { requestId });
  try {
    const connection = await ensureExtensionConnection(action);
    traceBridgeEvent(connection.connected ? "connection_ready" : "connection_unavailable", {
      requestId,
      elapsedMs: Date.now() - start
    });
    return connection;
  } catch (error) {
    traceBridgeEvent("connection_failed", { requestId, elapsedMs: Date.now() - start });
    throw error;
  }
}
async function runAsyncAttempt({ jobId, action, params, payload, attempt }) {
  const requestId = `${jobId}:a${attempt}`;
  const connection = await traceExtensionConnection(action, requestId);
  if (!connection.connected) {
    updateJob(jobId, {
      status: "error",
      stage: "extension_disconnected",
      error: extensionConnectionError(connection)
    });
    return;
  }
  const bridgeBrowserSessionId = retainBridgeOwnedBrowser(connection.launch?.bridgeBrowserSessionId, connection.browser);
  lastDispatchedRequestId = requestId;
  traceBridgeEvent("action_dispatched", { action, requestId, async: true });
  requestIndex.set(requestId, { jobId, attempt, updatedAt: Date.now() });
  schedulePersistRequestIndex();
  appendJobEvent(jobId, "attempt_started", { attempt, requestId });
  updateJob(jobId, {
    status: "running",
    stage: "awaiting_extension_result",
    attempt,
    activeRequestId: requestId
  });
  const timeoutId = setTimeout(() => {
    pendingRequests.delete(requestId);
    traceBridgeEvent("action_timeout", { requestId, async: true });
    schedulePersistRequestIndex();
    const job = asyncJobs.get(jobId);
    if (!job || job.status !== "running") return;
    const timedOutAttempt = Number(job.attempt || attempt);
    appendJobEvent(jobId, "attempt_timeout", { attempt: timedOutAttempt });
    updateJob(jobId, {
      status: "error",
      stage: "timed_out",
      error: `Scraping timeout (${Math.floor(ASYNC_ATTEMPT_TIMEOUT_MS / 1e3)}s) for action: ${action}`,
      retryCount: 0
    });
    releaseBridgeOwnedBrowser(bridgeBrowserSessionId, "async_action_timed_out");
  }, ASYNC_ATTEMPT_TIMEOUT_MS);
  pendingRequests.set(requestId, {
    timeoutId,
    jobId,
    action,
    startedAt: Date.now(),
    resolve: (result) => {
      clearTimeout(timeoutId);
      requestIndex.delete(requestId);
      schedulePersistRequestIndex();
      finalizeAsyncJobResult(jobId, result, attempt);
      releaseBridgeOwnedBrowser(bridgeBrowserSessionId, "async_action_finished");
    }
  });
  connection.socket.send(JSON.stringify({
    method: "execute_action",
    params: { action, params },
    requestId
  }));
}
function requestExtension({ connection, action, params, requestId, limitMs }) {
  return new Promise((resolve) => {
    const timer = createAttemptTimer(limitMs, () => {
      pendingRequests.delete(requestId);
      traceBridgeEvent("action_timeout", { requestId, action });
      resolve({ data: [], errorCode: "BRIDGE_TIMEOUT", errorMessage: `Scraping timeout (${Math.floor(limitMs / 1e3)}s) for action: ${action}` });
    });
    pendingRequests.set(requestId, {
      action,
      timer,
      startedAt: Date.now(),
      resolve: (result) => {
        timer.stop();
        resolve(result);
      }
    });
    connection.socket.send(JSON.stringify({ method: "execute_action", params: { action, params }, requestId }));
  });
}
async function runBatchItem(jobId, index, { action, params }, slot) {
  const requestId = `svc-${Date.now()}-${requestIdCounter++}`;
  const connection = await traceExtensionConnection(action, requestId);
  if (!connection.connected) return { status: "failed", errorCode: "CONNECTION_LOST", errorMessage: extensionConnectionError(connection) };
  const bridgeBrowserSessionId = retainBridgeOwnedBrowser(connection.launch?.bridgeBrowserSessionId, connection.browser);
  traceBridgeEvent("action_dispatched", { action, requestId, jobId, index });
  try {
    const result = normalizeActionResult(await requestExtension({
      connection,
      action,
      requestId,
      params: { ...params, windowSlot: slot, collectLimitMs: JOB_COLLECT_LIMIT_MS },
      limitMs: JOB_COLLECT_LIMIT_MS + RESULT_GRACE_MS
    }));
    const historyPath = isHardActionResultFailure(result) ? "" : await keepHistory(action, params, result);
    return { ...toBatchItemResult(result), ...historyPath ? { historyPath } : {} };
  } finally {
    releaseBridgeOwnedBrowser(bridgeBrowserSessionId, "batch_item_finished");
  }
}
async function runBatchJob(jobId, { items, concurrency }, savePath, targetWarning) {
  const { results, stopCode } = await runBatch({
    items,
    concurrency,
    runItem: (item, slot) => runBatchItem(jobId, items.indexOf(item), item, slot),
    isWaitingUser: () => Boolean(findUserAction(pendingRequests.values())),
    onUpdate: (current) => {
      const done = current.filter((item) => item.status !== "skipped").length;
      enqueueWrite(() => writeBatchFile(savePath, current), `write_batch:${jobId}`);
      updateJob(jobId, { stage: `batch ${done}/${items.length}`, progress: Math.round(done / items.length * 100) });
    }
  });
  const meta = batchMeta({ results, stopCode });
  traceBridgeEvent(stopCode ? "batch_stopped" : "batch_finished", { jobId, ok: meta.ok, partial: meta.partial, failed: meta.failed, skipped: meta.skipped, code: stopCode || void 0 });
  let writeError = "";
  await enqueueWrite(
    () => writeBatchFile(savePath, results).catch((error) => {
      writeError = error.message;
    }),
    `write_batch:${jobId}`
  );
  updateJob(jobId, { status: "completed", stage: "completed", data: results, meta, savePath: writeError ? "" : savePath, saveWarning: writeError || targetWarning, completedAt: Date.now() });
  return results;
}
async function writeBatchFile(savePath, results) {
  await fs.promises.mkdir(path.dirname(savePath), { recursive: true });
  await writeFileAtomicAsync(savePath, JSON.stringify(results, null, 2));
}
function startBatchJob(payload) {
  const { tool, items, concurrency, save_dir: saveDir } = payload;
  if (!Array.isArray(items) || !items.length || items.some((item) => !item?.action || !item.params)) throw new Error("items \u65E0\u6548");
  const jobId = `job-${Date.now()}-${requestIdCounter++}`;
  const { savePath, warning: saveWarning } = resolveResultTarget({ saveDir, dataDir: JOBS_DIR, fileName: `batch_${toSafeFileName(tool)}_${jobId}_results.json` });
  asyncJobs.set(jobId, {
    status: "running",
    stage: `batch 0/${items.length}`,
    action: "batch_collect",
    query: tool,
    startTime: Date.now(),
    createdAt: Date.now(),
    retryCount: 0,
    attempt: 1,
    lastUpdateAt: Date.now(),
    anticipatedSavePath: savePath,
    saveWarning,
    events: []
  });
  schedulePersistAsyncJobs();
  appendJobEvent(jobId, "job_created", { action: "batch_collect", tool, items: items.length, concurrency });
  const finished = runBatchJob(jobId, { items, concurrency }, savePath, saveWarning).catch((error) => {
    updateJob(jobId, { status: "error", stage: "batch_failed", error: error.message });
    return [];
  });
  return { jobId, savePath, finished };
}
async function dispatchScheduledTaskToExtension(task, run) {
  const action = String(task.triggerAction || "start_flywheel_task");
  const connection = await ensureExtensionConnection(action);
  if (!connection.connected) {
    const error = new Error(extensionConnectionError(connection));
    error.code = "EXTENSION_DISCONNECTED";
    throw error;
  }
  const bridgeBrowserSessionId = retainBridgeOwnedBrowser(
    connection.launch?.bridgeBrowserSessionId,
    connection.browser
  );
  const requestId = `scheduled-${Date.now()}-${requestIdCounter++}`;
  const payload = run?.payload || { action, params: {} };
  const params = payload.params && typeof payload.params === "object" ? payload.params : {};
  lastDispatchedRequestId = requestId;
  traceBridgeEvent("scheduled_trigger_sent", {
    action,
    requestId,
    taskRef: task.taskRef,
    triggerId: run.triggerId
  });
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (callback, value) => {
      if (settled) return;
      settled = true;
      pendingRequests.delete(requestId);
      releaseBridgeOwnedBrowser(bridgeBrowserSessionId, "scheduled_trigger_finished");
      callback(value);
    };
    const timeoutId = setTimeout(() => {
      const error = new Error(`Scheduled trigger acknowledgement timed out after ${Math.floor(SCHEDULED_TRIGGER_TIMEOUT_MS / 1e3)}s`);
      error.code = "TRIGGER_ACK_TIMEOUT";
      traceBridgeEvent("scheduled_trigger_timeout", { requestId, taskRef: task.taskRef });
      finish(reject, error);
    }, SCHEDULED_TRIGGER_TIMEOUT_MS);
    timeoutId.unref?.();
    pendingRequests.set(requestId, {
      timeoutId,
      action,
      startedAt: Date.now(),
      resolve: (result) => {
        const actionResult = normalizeActionResult(result);
        const resultData = actionResult.data;
        const businessError = resultData && typeof resultData === "object" && !Array.isArray(resultData) ? resultData.error : "";
        if (isHardActionResultFailure(actionResult) || businessError || resultData?.accepted === false) {
          const error = new Error(
            actionResult.errorMessage || actionResult.errorCode || businessError || "Extension rejected scheduled trigger"
          );
          error.code = actionResult.errorCode || "TRIGGER_REJECTED";
          traceBridgeEvent("scheduled_trigger_rejected", {
            requestId,
            taskRef: task.taskRef,
            errorCode: error.code
          });
          finish(reject, error);
          return;
        }
        traceBridgeEvent("scheduled_trigger_acknowledged", {
          requestId,
          taskRef: task.taskRef,
          triggerId: run.triggerId
        });
        finish(resolve, {
          requestId,
          accepted: true,
          browser: connection.browser || "",
          meta: actionResult.meta || null
        });
      }
    });
    try {
      if (!connection.socket || connection.socket.readyState !== 1) {
        const error = new Error("Extension socket is not open");
        error.code = "EXTENSION_SOCKET_NOT_OPEN";
        throw error;
      }
      connection.socket.send(JSON.stringify({
        method: "execute_action",
        params: { action, params },
        requestId
      }));
    } catch (error) {
      clearTimeout(timeoutId);
      finish(reject, error);
    }
  });
}
function initializeScheduledTaskRuntime() {
  scheduledTaskStore = openScheduledTaskStore({ filePath: SCHEDULED_TASKS_STORE_PATH, maxRuns: SCHEDULED_MAX_RUNS_PER_TASK });
  scheduledTaskScheduler = new ScheduledTaskScheduler({
    store: scheduledTaskStore,
    dispatchTask: dispatchScheduledTaskToExtension,
    misfireGraceMs: SCHEDULED_MISFIRE_GRACE_MS,
    onError: (error) => console.error(`Scheduled task scheduler failed: ${error.message}`)
  });
  scheduledTaskScheduler.start();
  console.log(`\u267B\uFE0F Restored scheduled flywheel tasks: ${scheduledTaskStore.list().length}`);
  monitorRuntime = createMonitorRuntime({ dataDir: JOBS_DIR, startBatch: startBatchJob, trace: traceBridgeEvent });
  monitorRuntime.start();
}
function countActiveTasks() {
  const jobs = [...asyncJobs.values()].filter((job) => job?.status === "running" && Number(job.startTime) >= SERVICE_STARTED_AT);
  const scheduled = [...pendingRequests.keys()].filter((requestId) => requestId.startsWith("scheduled-"));
  return jobs.length + scheduled.length + activeCollections.size;
}
function gracefulShutdown(reason) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`\u{1F6D1} Service shutting down: ${reason}`);
  for (const [_requestId, pending] of pendingRequests) {
    clearTimeout(pending.timeoutId);
    pending.resolve({ error: "Service is shutting down" });
  }
  pendingRequests.clear();
  saveAsyncJobsToDiskNow();
  saveRequestIndexToDiskNow();
  if (persistJobsTimer) {
    clearTimeout(persistJobsTimer);
    persistJobsTimer = null;
  }
  if (persistRequestIndexTimer) {
    clearTimeout(persistRequestIndexTimer);
    persistRequestIndexTimer = null;
  }
  if (cleanupTimer) {
    clearInterval(cleanupTimer);
    cleanupTimer = null;
  }
  scheduledTaskScheduler?.stop();
  monitorRuntime?.stop();
  try {
    if (extensionSocket && extensionSocket.readyState === 1) {
      extensionSocket.close(1001, "service_shutdown");
    }
  } catch (_e) {
  }
  try {
    wss.close(() => {
      server.close(() => process.exit(0));
    });
  } catch (_e) {
    try {
      server.close(() => process.exit(0));
    } catch (__e) {
      process.exit(0);
    }
  }
}
wss = new WebSocketServer({
  port: WS_PORT,
  host: "127.0.0.1",
  verifyClient: ({ req }) => {
    const allowed = allowedExtensionOrigins();
    if (isExtensionRequest(req, allowed)) return true;
    const origin = requestOrigin(req);
    if (origin.startsWith("chrome-extension://") && !allowed.has(origin) && origin !== rejectedExtensionOrigin) {
      rejectedExtensionOrigin = origin;
      traceBridgeEvent("extension_origin_rejected", { origin });
    }
    return false;
  }
});
wss.on("connection", (ws, request) => {
  rejectedExtensionOrigin = "";
  const browser = detectBrowserFromUserAgent(request?.headers?.["user-agent"]);
  const connectionId = `connection-${Date.now()}-${extensionConnectionCounter++}`;
  const connection = { id: connectionId, socket: ws, browser, connectedAt: Date.now(), installationId: "" };
  extensionConnections.set(connectionId, connection);
  if (browser) persistLastBrowserConnection(browser);
  console.log(`\u2705 Browser extension connected to Service Layer${browser ? ` (${browser})` : ""}`);
  extensionSocket = ws;
  lastExtensionConnectedAt = Date.now();
  traceBridgeEvent("extension_connected", { browser, connectionId, clientCount: wss.clients.size });
  ws.on("message", (message) => {
    try {
      const parsed = JSON.parse(message);
      const handshakeMethods = /* @__PURE__ */ new Set(["gecho_extension_handshake", "extension_handshake", "handshake"]);
      if (handshakeMethods.has(parsed.method)) {
        const identity = parsed.params && typeof parsed.params === "object" ? parsed.params : parsed;
        const extensionId = String(identity.extensionId || "").trim();
        if (extensionId && !allowedExtensionOrigins().has(`chrome-extension://${extensionId}`)) {
          traceBridgeEvent("extension_handshake_rejected", { browser, extensionId });
          ws.close(1008, "unexpected_extension_id");
          return;
        }
        const handshakeBrowser = normalizeBrowserName(identity.browser) || browser;
        if (handshakeBrowser) {
          persistLastBrowserConnection(handshakeBrowser, {
            profileId: identity.profileId || identity.profileDirectory,
            profileDisplayName: identity.profileDisplayName,
            installationId: identity.installationId || identity.profileInstallationId,
            extensionVersion: identity.extensionVersion || identity.version
          });
        }
        ws.extensionIdentity = {
          extensionId: extensionId || GECHO_EXTENSION_ID,
          extensionVersion: String(identity.extensionVersion || identity.version || "").slice(0, 80),
          profileId: normalizeProfileId(identity.profileId || identity.profileDirectory),
          installationId: String(identity.installationId || identity.profileInstallationId || "").slice(0, 160)
        };
        connection.browser = handshakeBrowser;
        connection.installationId = ws.extensionIdentity.installationId;
        traceBridgeEvent("extension_handshake", { browser: handshakeBrowser, profileId: ws.extensionIdentity.profileId });
        return;
      }
      if (parsed.method === "action_progress" && parsed.requestId) {
        traceBridgeEvent("extension_progress", { requestId: parsed.requestId });
        const pending = pendingRequests.get(parsed.requestId);
        if (!pending) {
          console.warn(`WARN action_progress requestId not found: ${parsed.requestId}`);
        }
        if (pending) {
          pending.userAction = toUserAction(parsed, pending.action);
          if (pending.userAction) pending.timer?.pause();
          else pending.timer?.resume();
          traceBridgeEvent("user_action", { requestId: parsed.requestId, action: pending.action, reason: pending.userAction?.reason || "resumed" });
        }
        let jobIdForProgress = pending?.jobId || "";
        if (!jobIdForProgress) {
          const parsedRef = resolveJobRefByRequestId(parsed.requestId);
          jobIdForProgress = parsedRef.jobId;
        }
        if (jobIdForProgress) {
          updateJob(jobIdForProgress, {
            stage: "extension_processing",
            lastProgressAt: Date.now(),
            progress: parsed.progress
          });
          appendJobEvent(jobIdForProgress, "progress", { progress: parsed.progress ?? null });
        }
      }
      if (parsed.method === "action_result" && parsed.requestId) {
        console.log(`\u{1F4E9} Received result from extension (ID: ${parsed.requestId})`);
        const actionResult = createActionResultEnvelope(parsed);
        const pending = pendingRequests.get(parsed.requestId);
        const resultCount = Array.isArray(actionResult.data) ? actionResult.data.length : void 0;
        traceBridgeEvent("extension_result", {
          requestId: parsed.requestId,
          matched: Boolean(pending),
          elapsedMs: pending?.startedAt ? Date.now() - pending.startedAt : void 0,
          count: resultCount,
          outcome: actionResult.meta?.status === "partial" ? "partial" : isHardActionResultFailure(actionResult) ? "failed" : resultCount === 0 ? "empty" : "received"
        });
        const acknowledge = (status) => {
          traceBridgeEvent("result_routing", { requestId: parsed.requestId, status });
          if (parsed.diagnosticAck !== true || ws.readyState !== 1) return;
          try {
            ws.send(JSON.stringify({ method: "diagnostic_ack", requestId: parsed.requestId, status }));
          } catch {
            traceBridgeEvent("ack_failed", { requestId: parsed.requestId });
          }
        };
        if (pending) {
          resolveActionResultByRequestId(parsed.requestId, actionResult, "with explicit requestId");
          acknowledge("received");
        } else {
          const recovered = resolveActionResultByRequestId(parsed.requestId, actionResult, "missed pending");
          acknowledge(recovered ? "recovered" : "unmatched");
          if (recovered) return;
          const keys = Array.from(pendingRequests.keys());
          console.warn(`WARN action_result requestId not found in pendingRequests: ${parsed.requestId}`);
          console.warn(`WARN pendingRequests.size=${pendingRequests.size}, sampleKeys=${JSON.stringify(keys.slice(0, 10))}`);
        }
      }
      if (parsed.method === "action_result" && !parsed.requestId) {
        const recoveredRequestId = resolveMissingActionResultRequestId(parsed);
        if (recoveredRequestId) {
          console.warn(`WARN action_result missing requestId; recovered as: ${recoveredRequestId}`);
          const recovered = resolveActionResultByRequestId(
            recoveredRequestId,
            createActionResultEnvelope(parsed),
            "missing requestId"
          );
          if (!recovered) {
            console.warn(`WARN action_result missing requestId recovery target was stale: ${recoveredRequestId}`);
          }
        } else {
          const keys = Array.from(pendingRequests.keys());
          console.warn(
            `WARN action_result missing requestId and cannot recover (pendingRequests.size=${keys.length})`
          );
        }
      }
    } catch (e) {
      console.error("Error parsing extension message:", e);
    }
  });
  ws.on("close", () => {
    console.log("\u274C Browser extension disconnected");
    extensionConnections.delete(connectionId);
    traceBridgeEvent("extension_disconnected", { browser: connection.browser, connectionId, clientCount: wss.clients.size });
    if (extensionSocket === ws) extensionSocket = null;
  });
  ws.on("error", (error) => {
    traceBridgeEvent("extension_socket_error", { message: error.message });
    console.warn(`Browser extension WebSocket error: ${error.message}`);
  });
});
loadAsyncJobsFromDisk();
failInterruptedBatches();
loadRequestIndexFromDisk();
checkJobsStoreWritable();
initializeScheduledTaskRuntime();
runJobCleanup();
cleanupTimer = setInterval(runJobCleanup, CLEANUP_INTERVAL_MS);
wss.on("error", (err) => {
  if (err.code === "EADDRINUSE") {
    console.error(`\u274C WS Port ${WS_PORT} is in use!`);
    process.exit(1);
  } else {
    console.error("WS Error:", err);
  }
});
function applyOnboardingLogo(html) {
  const logo = `<img class="brand-logo" src="${GECHO_LOGO_DATA_URI}" width="78" height="22" alt="Gecho" style="display:block;width:78px;height:22px">`;
  return html.replace('<span class="mark"><i></i><i></i></span><span>Gecho</span>', logo);
}
function applyOnboardingFooter(html) {
  const aboutUrl = escapeHtml(GECHO_ABOUT_URL || "https://www.gecho.ai/about/");
  const websiteUrl = escapeHtml(GECHO_WEBSITE_URL || "https://gecho.ai/");
  const footer = `<section class="privacy-strip" aria-label="\u9690\u79C1\u8BF4\u660E"><div class="privacy-icon">\u2713</div><div><strong>\u9690\u79C1\u4F18\u5148\uFF0C\u4F60\u7684\u6D4F\u89C8\u5668\u7531\u4F60\u638C\u63A7</strong><span>Gecho \u901A\u8FC7\u672C\u5730 Bridge \u8FDE\u63A5\u4F60\u7684\u6D4F\u89C8\u5668\uFF0C\u7EDD\u4E0D\u8BFB\u53D6\u6216\u4FDD\u5B58\u8D26\u53F7\u5BC6\u7801\uFF1B\u6D4F\u89C8\u5668\u6570\u636E\u4EC5\u5728\u4F60\u6388\u6743\u7684\u4EFB\u52A1\u8303\u56F4\u5185\u5904\u7406\u3002</span></div></section><footer class="site-footer"><div class="footer-brand"><strong>Gecho</strong><small>\xA9 2026 Gecho</small></div><div class="footer-links"><a class="text-link" href="${aboutUrl}" target="_blank" rel="noopener">\u5173\u4E8E Gecho</a><a class="text-link" href="${websiteUrl}" target="_blank" rel="noopener">\u5B98\u7F51</a><span>\u9690\u79C1\u653F\u7B56</span></div></footer>`;
  return html.replace("</footer></main><script>", `</footer>${footer}</main><script>`);
}
function applyOnboardingStateCopy(html, locale) {
  const english = locale === "en";
  const copy = english ? {
    readyNav: "Browser connected",
    waitingNav: "Waiting for extension",
    notDetectedMarker: "not detected",
    eyebrowReady: "Task running \xB7 Browser connected",
    eyebrowWaiting: "Action required \xB7 Connect your browser",
    eyebrowNotDetected: "Extension not detected \xB7 Check your browser",
    eyebrowStarting: "First use \xB7 Connecting your browser",
    kickerReady: "Current task is running",
    kickerWaiting: "Current task is waiting for you",
    kickerNotDetected: "Current task is waiting for the extension",
    kickerStarting: "Current task is being prepared",
    noteReady: "The extension is connected. Keep this browser window open while Bridge continues your task.",
    noteWaiting: "The Gecho extension must be installed and enabled before the task can start. Keep this page open after installation and Bridge will continue automatically.",
    noteNotDetected: "The extension was not detected. Confirm it is installed, enabled, and signed in, then click Check connection again.",
    noteStarting: "Bridge is starting the browser and checking the extension. Keep this page open.",
    titleReady: "Your task is continuing",
    titleWaiting: "Install the extension to continue",
    titleNotDetected: "Connect the extension to continue",
    titleStarting: "Your task will continue after connection",
    leadReady: "The extension is connected. Bridge is running the current task in your browser.",
    leadWaiting: "Install and enable the extension in the official store. Bridge will resume the current task automatically.",
    leadNotDetected: "Check that the extension is installed, enabled, and signed in with this browser Profile, then recheck the connection.",
    leadStarting: "Bridge is preparing the browser environment. The current task will resume when the extension connects.",
    extensionTitleReady: "Extension connected",
    extensionTitleWaiting: "Install and connect the extension",
    extensionTitleNotDetected: "Check the extension connection",
    extensionTitleStarting: "Waiting for the extension",
    extensionCopyReady: "Connection confirmed. Bridge is continuing the current task.",
    extensionCopyWaiting: "Click Install above, then confirm the installation and enable the extension.",
    extensionCopyNotDetected: "Confirm the extension is installed, enabled, and signed in, then click Check connection again.",
    extensionCopyStarting: "Bridge is checking the Gecho extension. No repeated action is needed yet.",
    taskTitleReady: "Run the current task",
    taskTitleWaiting: "Waiting to continue",
    taskTitleNotDetected: "Waiting for the connection",
    taskTitleStarting: "Waiting to start"
  } : {
    readyNav: "\u6D4F\u89C8\u5668\u5DF2\u8FDE\u63A5",
    waitingNav: "\u7B49\u5F85\u6269\u5C55",
    notDetectedMarker: "\u672A\u68C0\u6D4B\u5230\u6269\u5C55",
    eyebrowReady: "\u4EFB\u52A1\u6267\u884C\u4E2D \xB7 \u6D4F\u89C8\u5668\u5DF2\u8FDE\u63A5",
    eyebrowWaiting: "\u9700\u8981\u64CD\u4F5C \xB7 \u8BF7\u5B8C\u6210\u6D4F\u89C8\u5668\u8FDE\u63A5",
    eyebrowNotDetected: "\u672A\u68C0\u6D4B\u5230\u6269\u5C55 \xB7 \u8BF7\u68C0\u67E5\u6D4F\u89C8\u5668",
    eyebrowStarting: "\u9996\u6B21\u4F7F\u7528 \xB7 \u6B63\u5728\u8FDE\u63A5\u6D4F\u89C8\u5668",
    kickerReady: "\u5F53\u524D\u4EFB\u52A1\u6B63\u5728\u6267\u884C",
    kickerWaiting: "\u5F53\u524D\u4EFB\u52A1\u7B49\u5F85\u4F60\u7684\u64CD\u4F5C",
    kickerNotDetected: "\u5F53\u524D\u4EFB\u52A1\u7B49\u5F85\u6269\u5C55\u8FDE\u63A5",
    kickerStarting: "\u5F53\u524D\u4EFB\u52A1\u6B63\u5728\u51C6\u5907",
    noteReady: "\u6269\u5C55\u5DF2\u8FDE\u63A5\u3002\u8BF7\u4FDD\u6301\u6D4F\u89C8\u5668\u7A97\u53E3\u6253\u5F00\uFF0CBridge \u6B63\u5728\u7EE7\u7EED\u5F53\u524D\u4EFB\u52A1\u3002",
    noteWaiting: "\u5FC5\u987B\u5B89\u88C5\u5E76\u542F\u7528 Gecho \u6269\u5C55\uFF0C\u4EFB\u52A1\u624D\u80FD\u5F00\u59CB\u3002\u5B8C\u6210\u540E\u8BF7\u4FDD\u6301\u6B64\u9875\u9762\u6253\u5F00\uFF0CBridge \u4F1A\u81EA\u52A8\u7EE7\u7EED\u3002",
    noteNotDetected: "\u672A\u68C0\u6D4B\u5230\u6269\u5C55\u3002\u8BF7\u786E\u8BA4\u6269\u5C55\u5DF2\u5B89\u88C5\u3001\u542F\u7528\u5E76\u767B\u5F55\uFF0C\u7136\u540E\u70B9\u51FB\u201C\u91CD\u65B0\u68C0\u6D4B\u8FDE\u63A5\u201D\u3002",
    noteStarting: "Bridge \u6B63\u5728\u542F\u52A8\u6D4F\u89C8\u5668\u5E76\u68C0\u6D4B\u6269\u5C55\uFF0C\u8BF7\u4FDD\u6301\u6B64\u9875\u9762\u6253\u5F00\u3002",
    titleReady: "\u4EFB\u52A1\u6B63\u5728\u7EE7\u7EED",
    titleWaiting: "\u5B89\u88C5\u6269\u5C55\u540E\uFF0C\u4EFB\u52A1\u5C06\u81EA\u52A8\u7EE7\u7EED",
    titleNotDetected: "\u8FDE\u63A5\u6269\u5C55\u540E\uFF0C\u4EFB\u52A1\u5C06\u81EA\u52A8\u7EE7\u7EED",
    titleStarting: "\u8FDE\u63A5\u5B8C\u6210\u540E\uFF0C\u4EFB\u52A1\u5C06\u81EA\u52A8\u7EE7\u7EED",
    leadReady: "\u6269\u5C55\u5DF2\u8FDE\u63A5\uFF0CBridge \u6B63\u5728\u6D4F\u89C8\u5668\u4E2D\u6267\u884C\u5F53\u524D\u4EFB\u52A1\u3002",
    leadWaiting: "\u8BF7\u5728\u5B98\u65B9\u5546\u5E97\u5B8C\u6210\u5B89\u88C5\u5E76\u542F\u7528\u6269\u5C55\uFF0CBridge \u4F1A\u81EA\u52A8\u6062\u590D\u5F53\u524D\u4EFB\u52A1\u3002",
    leadNotDetected: "\u8BF7\u786E\u8BA4\u5F53\u524D\u6D4F\u89C8\u5668 Profile \u4E2D\u7684\u6269\u5C55\u5DF2\u5B89\u88C5\u3001\u542F\u7528\u5E76\u767B\u5F55\uFF0C\u7136\u540E\u91CD\u65B0\u68C0\u6D4B\u8FDE\u63A5\u3002",
    leadStarting: "Bridge \u6B63\u5728\u51C6\u5907\u6D4F\u89C8\u5668\u73AF\u5883\uFF0C\u6269\u5C55\u8FDE\u63A5\u540E\u4F1A\u81EA\u52A8\u6062\u590D\u5F53\u524D\u4EFB\u52A1\u3002",
    extensionTitleReady: "\u6269\u5C55\u5DF2\u8FDE\u63A5",
    extensionTitleWaiting: "\u5B89\u88C5\u5E76\u8FDE\u63A5\u6269\u5C55",
    extensionTitleNotDetected: "\u68C0\u67E5\u6269\u5C55\u8FDE\u63A5",
    extensionTitleStarting: "\u7B49\u5F85\u6269\u5C55\u8FDE\u63A5",
    extensionCopyReady: "\u8FDE\u63A5\u5DF2\u786E\u8BA4\uFF0CBridge \u6B63\u5728\u7EE7\u7EED\u5F53\u524D\u4EFB\u52A1\u3002",
    extensionCopyWaiting: "\u70B9\u51FB\u4E0A\u65B9\u5B89\u88C5\u6309\u94AE\uFF0C\u5728\u5B98\u65B9\u5546\u5E97\u786E\u8BA4\u5B89\u88C5\u5E76\u542F\u7528\u6269\u5C55\u3002",
    extensionCopyNotDetected: "\u8BF7\u786E\u8BA4\u6269\u5C55\u5DF2\u5B89\u88C5\u3001\u542F\u7528\u5E76\u767B\u5F55\uFF0C\u7136\u540E\u70B9\u51FB\u201C\u91CD\u65B0\u68C0\u6D4B\u8FDE\u63A5\u201D\u3002",
    extensionCopyStarting: "Bridge \u6B63\u5728\u68C0\u6D4B Gecho \u6269\u5C55\uFF0C\u6682\u65F6\u65E0\u9700\u91CD\u590D\u64CD\u4F5C\u3002",
    taskTitleReady: "\u6267\u884C\u5F53\u524D\u4EFB\u52A1",
    taskTitleWaiting: "\u7B49\u5F85\u4EFB\u52A1\u7EE7\u7EED",
    taskTitleNotDetected: "\u7B49\u5F85\u8FDE\u63A5\u5B8C\u6210",
    taskTitleStarting: "\u7B49\u5F85\u4EFB\u52A1\u5F00\u59CB"
  };
  const extensionTitle = english ? "Install and connect the extension" : "\u5B89\u88C5\u5E76\u8FDE\u63A5\u6269\u5C55";
  const extensionCopy = english ? "Click Install above, then confirm \u201CAdd to Chrome\u201D in the official store." : "\u70B9\u51FB\u4E0A\u65B9\u5B89\u88C5\u6309\u94AE\uFF0C\u5728\u5B98\u65B9\u5546\u5E97\u786E\u8BA4\u201C\u6DFB\u52A0\u81F3 Chrome\u201D\u3002";
  const taskTitle = english ? "Continue the current task" : "\u7EE7\u7EED\u5F53\u524D\u4EFB\u52A1";
  const withIds = html.replace('<div class="eyebrow">', '<div class="eyebrow" id="eyebrow">').replace('<div class="card-kicker">', '<div class="card-kicker" id="card-kicker">').replace('<h2 class="section-title">', '<h2 class="section-title" id="readiness-title">').replace('<p class="section-lead">', '<p class="section-lead" id="readiness-lead">').replace(`<h3 class="step-title">${extensionTitle}</h3>`, `<h3 class="step-title" id="extension-title">${extensionTitle}</h3>`).replace(`<p class="step-copy">${extensionCopy}</p>`, `<p class="step-copy" id="extension-copy">${extensionCopy}</p>`).replace(`<h3 class="step-title">${taskTitle}</h3>`, `<h3 class="step-title" id="task-title">${taskTitle}</h3>`);
  const stateScript = `<script>(function(){const copy=${JSON.stringify(copy)};function sync(){const nav=document.getElementById('nav-status')?.textContent||'';const status=document.getElementById('status')?.textContent||'';const ready=nav===copy.readyNav;const waiting=nav===copy.waitingNav;const notDetected=waiting&&status.toLowerCase().includes(copy.notDetectedMarker.toLowerCase());const key=ready?'Ready':notDetected?'NotDetected':waiting?'Waiting':'Starting';const suffix=key==='Ready'?'Ready':key==='NotDetected'?'NotDetected':key==='Waiting'?'Waiting':'Starting';const set=(id,value)=>{const el=document.getElementById(id);if(el)el.textContent=value};set('eyebrow',copy['eyebrow'+suffix]);set('card-kicker',copy['kicker'+suffix]);set('task-note',copy['note'+suffix]);set('readiness-title',copy['title'+suffix]);set('readiness-lead',copy['lead'+suffix]);set('extension-title',copy['extensionTitle'+suffix]);set('extension-copy',copy['extensionCopy'+suffix]);set('task-title',copy['taskTitle'+suffix])}sync();setInterval(sync,500)})();</script>`;
  return withIds.replace("</body>", `${stateScript}</body>`);
}
function getOnboardingLocale(acceptLanguage) {
  return /^zh(?:[-_,;]|$)/i.test(String(acceptLanguage || "").trim()) ? "zh" : "en";
}
var ONBOARDING_STATUS_MESSAGES = {
  zh: {
    idle: "\u6B63\u5728\u68C0\u67E5\u6D4F\u89C8\u5668\u73AF\u5883\u2026",
    browser_starting: "\u6B63\u5728\u542F\u52A8\u6D4F\u89C8\u5668\uFF0C\u51C6\u5907\u8FDE\u63A5\u2026",
    waiting_user_install_or_enable: "\u5FC5\u987B\u5B89\u88C5\u5E76\u542F\u7528 Gecho \u6269\u5C55\uFF0C\u4EFB\u52A1\u624D\u80FD\u5F00\u59CB\u3002",
    ready: "\u6269\u5C55\u5DF2\u8FDE\u63A5\uFF0C\u6B63\u5728\u7EE7\u7EED\u4EFB\u52A1\u3002",
    extension_not_connected: "\u672A\u68C0\u6D4B\u5230 Gecho \u6269\u5C55\uFF0C\u8BF7\u5B89\u88C5\u3001\u542F\u7528\u5E76\u767B\u5F55\u3002"
  },
  en: {
    idle: "Checking your browser environment\u2026",
    browser_starting: "Starting the browser and preparing the connection\u2026",
    waiting_user_install_or_enable: "The Gecho extension is required before a task can start.",
    ready: "Extension connected. Continuing your task.",
    extension_not_connected: "Gecho extension not detected. Install, enable, and sign in to continue."
  }
};
function applyOnboardingCopy(html) {
  const replacements = {
    "\u9996\u6B21\u4F7F\u7528 \xB7 \u6D4F\u89C8\u5668\u8FDE\u63A5": "\u9996\u6B21\u4F7F\u7528 \xB7 \u5FC5\u987B\u5B8C\u6210\u6D4F\u89C8\u5668\u8FDE\u63A5",
    "\u5B89\u88C5 Gecho \u6269\u5C55\u540E\uFF0CAI \u5C06\u5728\u4F60\u5DF2\u767B\u5F55\u7684\u6D4F\u89C8\u5668\u73AF\u5883\u4E2D\u5B8C\u6210\u68C0\u7D22\u3001\u91C7\u96C6\u4E0E\u5206\u6790\u3002\u5F53\u524D\u4EFB\u52A1\u4F1A\u81EA\u52A8\u7EE7\u7EED\uFF0C\u65E0\u9700\u56DE\u5230 Trae \u518D\u6B21\u6267\u884C\u3002": "Gecho \u6269\u5C55\u662F\u6267\u884C\u4EFB\u52A1\u7684\u5FC5\u8981\u7EC4\u4EF6\u3002\u672A\u5B89\u88C5\u5E76\u542F\u7528\u6269\u5C55\uFF0C\u4EFB\u52A1\u65E0\u6CD5\u5F00\u59CB\u3002\u70B9\u51FB\u4E0B\u65B9\u6309\u94AE\u5B89\u88C5\uFF0C\u5B8C\u6210\u540E Bridge \u4F1A\u81EA\u52A8\u68C0\u6D4B\u5E76\u7EE7\u7EED\u3002",
    "\u5F53\u524D\u6B63\u5728\u51C6\u5907": "\u5F53\u524D\u4EFB\u52A1\u7B49\u5F85\u6269\u5C55\u8FDE\u63A5",
    "\u6B63\u5728\u68C0\u6D4B Gecho \u6269\u5C55\u2026": "\u6B63\u5728\u68C0\u67E5\u6D4F\u89C8\u5668\u73AF\u5883\u2026",
    "\u8BF7\u5728\u5F53\u524D\u6D4F\u89C8\u5668\u5B8C\u6210\u5B89\u88C5\uFF0C\u8FDE\u63A5\u6210\u529F\u540E\u4F1A\u81EA\u52A8\u7EE7\u7EED\u3002": "\u5FC5\u987B\u5B89\u88C5\u5E76\u542F\u7528 Gecho \u6269\u5C55\uFF0C\u4EFB\u52A1\u624D\u80FD\u5F00\u59CB\u3002\u5B8C\u6210\u540E\u8BF7\u4FDD\u6301\u6B64\u9875\u9762\u6253\u5F00\uFF0CBridge \u4F1A\u81EA\u52A8\u7EE7\u7EED\u3002",
    "\u8BF7\u4F7F\u7528\u5B89\u88C5\u6269\u5C55\u7684\u540C\u4E00\u4E2A\u6D4F\u89C8\u5668 Profile\uFF1B\u5982\u9700\u767B\u5F55\u5E73\u53F0\uFF0C\u8BF7\u5148\u5728\u6D4F\u89C8\u5668\u4E2D\u5B8C\u6210\u3002": "\u672A\u5B89\u88C5\u3001\u672A\u542F\u7528\u6216\u672A\u767B\u5F55 Gecho \u6269\u5C55\uFF0C\u4EFB\u52A1\u65E0\u6CD5\u5F00\u59CB\u3002\u8BF7\u4F7F\u7528\u540C\u4E00\u4E2A\u6D4F\u89C8\u5668 Profile \u5B8C\u6210\u5B89\u88C5\u548C\u767B\u5F55\u3002"
  };
  return Object.entries(replacements).sort((a, b) => b[0].length - a[0].length).reduce((result, [source, target]) => result.split(source).join(target), html);
}
function applyOnboardingLocale(html, locale) {
  if (locale !== "en") return html;
  const replacements = {
    'lang="zh-CN"': 'lang="en"',
    "\u9996\u6B21\u4F7F\u7528 \xB7 \u5FC5\u987B\u5B8C\u6210\u6D4F\u89C8\u5668\u8FDE\u63A5": "First use \xB7 Browser connection required",
    "Gecho \u6269\u5C55\u662F\u6267\u884C\u4EFB\u52A1\u7684\u5FC5\u8981\u7EC4\u4EF6\u3002\u672A\u5B89\u88C5\u5E76\u542F\u7528\u6269\u5C55\uFF0C\u4EFB\u52A1\u65E0\u6CD5\u5F00\u59CB\u3002\u70B9\u51FB\u4E0B\u65B9\u6309\u94AE\u5B89\u88C5\uFF0C\u5B8C\u6210\u540E Bridge \u4F1A\u81EA\u52A8\u68C0\u6D4B\u5E76\u7EE7\u7EED\u3002": "The Gecho extension is required to run tasks. Without it installed and enabled, a task cannot start. Click Install below and Bridge will detect it and continue automatically.",
    "\u5B89\u88C5 Gecho \u6269\u5C55": "Install Gecho extension",
    "\u5F53\u524D\u4EFB\u52A1\u7B49\u5F85\u6269\u5C55\u8FDE\u63A5": "Current task waiting for extension",
    "\u5FC5\u987B\u5B89\u88C5\u5E76\u542F\u7528 Gecho \u6269\u5C55\uFF0C\u4EFB\u52A1\u624D\u80FD\u5F00\u59CB\u3002\u5B8C\u6210\u540E\u8BF7\u4FDD\u6301\u6B64\u9875\u9762\u6253\u5F00\uFF0CBridge \u4F1A\u81EA\u52A8\u7EE7\u7EED\u3002": "The Gecho extension must be installed and enabled before the task can start. Keep this page open after installation and Bridge will continue automatically.",
    "\u672A\u5B89\u88C5\u3001\u672A\u542F\u7528\u6216\u672A\u767B\u5F55 Gecho \u6269\u5C55\uFF0C\u4EFB\u52A1\u65E0\u6CD5\u5F00\u59CB\u3002\u8BF7\u4F7F\u7528\u540C\u4E00\u4E2A\u6D4F\u89C8\u5668 Profile \u5B8C\u6210\u5B89\u88C5\u548C\u767B\u5F55\u3002": "The task cannot start until the Gecho extension is installed, enabled, and signed in. Use the same browser Profile to install and sign in.",
    "\u6B63\u5728\u68C0\u67E5\u6D4F\u89C8\u5668\u73AF\u5883\u2026": "Checking your browser environment\u2026",
    "\u6B63\u5728\u542F\u52A8\u6D4F\u89C8\u5668\uFF0C\u51C6\u5907\u8FDE\u63A5\u2026": "Starting the browser and preparing the connection\u2026",
    "\u5FC5\u987B\u5B89\u88C5\u5E76\u542F\u7528 Gecho \u6269\u5C55\uFF0C\u4EFB\u52A1\u624D\u80FD\u5F00\u59CB\u3002": "The Gecho extension is required before a task can start.",
    "\u672A\u68C0\u6D4B\u5230 Gecho \u6269\u5C55\uFF0C\u8BF7\u5B89\u88C5\u3001\u542F\u7528\u5E76\u767B\u5F55\u3002": "Gecho extension not detected. Install, enable, and sign in to continue.",
    "\u6269\u5C55\u5DF2\u8FDE\u63A5\uFF0C\u6B63\u5728\u7EE7\u7EED\u4EFB\u52A1\u3002": "Extension connected. Continuing your task.",
    "Gecho \xB7 \u6D4F\u89C8\u5668\u51C6\u5907\u4E2D\u5FC3": "Gecho \xB7 Browser Setup",
    "\u9996\u6B21\u4F7F\u7528 \xB7 \u6D4F\u89C8\u5668\u8FDE\u63A5": "First use \xB7 Browser connection",
    "\u8BA9 AI \u5728\u4F60\u7684<em>\u771F\u5B9E\u6D4F\u89C8\u5668</em>\u4E2D\u5B8C\u6210\u4EFB\u52A1": "Let AI work in your <em>real browser</em>",
    "\u5B89\u88C5 Gecho \u6269\u5C55\u540E\uFF0CAI \u5C06\u5728\u4F60\u5DF2\u767B\u5F55\u7684\u6D4F\u89C8\u5668\u73AF\u5883\u4E2D\u5B8C\u6210\u68C0\u7D22\u3001\u91C7\u96C6\u4E0E\u5206\u6790\u3002\u5F53\u524D\u4EFB\u52A1\u4F1A\u81EA\u52A8\u7EE7\u7EED\uFF0C\u65E0\u9700\u56DE\u5230 Trae \u518D\u6B21\u6267\u884C\u3002": "Install the Gecho extension and AI can search, collect, and analyze data in your signed-in browser. Your current task will continue automatically.",
    "\u91CD\u65B0\u68C0\u6D4B\u8FDE\u63A5": "Check connection again",
    "\u6D4F\u89C8\u5668\u51C6\u5907\u4E2D": "Preparing browser",
    "\u5F53\u524D\u6B63\u5728\u51C6\u5907": "Preparing now",
    "\u6D4F\u89C8\u5668\u81EA\u52A8\u5316\u4EFB\u52A1": "Browser automation task",
    "\u6B63\u5728\u68C0\u6D4B Gecho \u6269\u5C55\u2026": "Detecting the Gecho extension\u2026",
    "\u8BF7\u5728\u5F53\u524D\u6D4F\u89C8\u5668\u5B8C\u6210\u5B89\u88C5\uFF0C\u8FDE\u63A5\u6210\u529F\u540E\u4F1A\u81EA\u52A8\u7EE7\u7EED\u3002": "Finish the installation in this browser and the task will continue automatically.",
    "\u8BF7\u4F7F\u7528\u5B89\u88C5\u6269\u5C55\u7684\u540C\u4E00\u4E2A\u6D4F\u89C8\u5668 Profile\uFF1B\u5982\u9700\u767B\u5F55\u5E73\u53F0\uFF0C\u8BF7\u5148\u5728\u6D4F\u89C8\u5668\u4E2D\u5B8C\u6210\u3002": "Use the same browser Profile where the extension is installed. Sign in to the platform in the browser if needed.",
    "\u51C6\u5907\u597D\u540E\uFF0C\u4EFB\u52A1\u5C06\u81EA\u52A8\u7EE7\u7EED": "Your task will continue automatically",
    "\u65E0\u9700\u624B\u52A8\u590D\u5236\u94FE\u63A5\u6216\u91CD\u65B0\u53D1\u8D77\u8BF7\u6C42\uFF0CBridge \u4F1A\u5728\u6269\u5C55\u8FDE\u63A5\u540E\u5B8C\u6210\u540E\u7EED\u6B65\u9AA4\u3002": "No need to copy links or start over. Bridge will finish the remaining steps after the extension connects.",
    "\u6B65\u9AA4 01": "STEP 01",
    "\u6B65\u9AA4 02": "STEP 02",
    "\u6B65\u9AA4 03": "STEP 03",
    "\u542F\u52A8\u6B63\u786E\u7684\u6D4F\u89C8\u5668": "Start the right browser",
    "\u6B63\u5728\u8BC6\u522B Chrome \u6216 Edge\u3002": "Detecting Chrome or Edge.",
    "\u5B89\u88C5\u5E76\u8FDE\u63A5\u6269\u5C55": "Install and connect the extension",
    "\u70B9\u51FB\u4E0A\u65B9\u5B89\u88C5\u6309\u94AE\uFF0C\u5728\u5B98\u65B9\u5546\u5E97\u786E\u8BA4\u201C\u6DFB\u52A0\u81F3 Chrome\u201D\u3002": "Click Install above, then confirm \u201CAdd to Chrome\u201D in the official store.",
    "\u7EE7\u7EED\u5F53\u524D\u4EFB\u52A1": "Continue the current task",
    "\u6269\u5C55\u5C31\u7EEA\u540E\u81EA\u52A8\u6253\u5F00\u4EFB\u52A1\u9875\u9762\u5E76\u6267\u884C\u3002": "The extension will open the task page and run it when ready.",
    "Gecho \u5982\u4F55\u5E2E\u52A9\u4F60\u5DE5\u4F5C": "How Gecho helps you work",
    "\u8FDE\u63A5\u7684\u662F\u4F60\u7684\u6D4F\u89C8\u5668\u73AF\u5883\uFF0C\u56E0\u6B64\u53EF\u4EE5\u5728\u4FDD\u7559\u767B\u5F55\u72B6\u6001\u4E0E\u4EBA\u5DE5\u63A7\u5236\u7684\u524D\u63D0\u4E0B\u6267\u884C\u4EFB\u52A1\u3002": "Gecho works in your browser environment, preserving your sign-in and keeping you in control.",
    "01 / \u6D4F\u89C8\u5668\u4E0A\u4E0B\u6587": "01 / BROWSER CONTEXT",
    "\u4FDD\u7559\u767B\u5F55\u72B6\u6001": "Keep your sign-in",
    "\u5728\u4F60\u81EA\u5DF1\u7684 Chrome \u6216 Edge Profile \u4E2D\u6267\u884C\uFF0C\u907F\u514D\u91CD\u590D\u767B\u5F55\u4E0E\u73AF\u5883\u4E22\u5931\u3002": "Run in your own Chrome or Edge Profile without repeated sign-ins or lost context.",
    "02 / \u81EA\u52A8\u6062\u590D": "02 / AUTOMATIC RECOVERY",
    "\u4EFB\u52A1\u4E0D\u4E2D\u65AD": "Keep tasks moving",
    "\u9996\u6B21\u5B89\u88C5\u5B8C\u6210\u540E\uFF0C\u7B49\u5F85\u4E2D\u7684\u4EFB\u52A1\u4F1A\u81EA\u52A8\u6062\u590D\uFF0C\u65E0\u9700\u56DE\u5230\u5BF9\u8BDD\u91CD\u65B0\u53D1\u8D77\u3002": "After installation, waiting tasks resume automatically without starting over in the chat.",
    "03 / \u59CB\u7EC8\u53EF\u63A7": "03 / ALWAYS IN CONTROL",
    "\u9700\u8981\u65F6\u4EBA\u5DE5\u63A5\u7BA1": "Take over when needed",
    "\u767B\u5F55\u3001\u9A8C\u8BC1\u7801\u6216\u5E73\u53F0\u9A8C\u8BC1\u4ECD\u7531\u4F60\u5728\u6D4F\u89C8\u5668\u4E2D\u786E\u8BA4\uFF0C\u8FC7\u7A0B\u6E05\u6670\u53EF\u89C1\u3002": "You confirm sign-ins, CAPTCHAs, and platform checks in the browser, with every step visible.",
    "\u9700\u8981\u8FDB\u4E00\u6B65\u4E86\u89E3 Gecho\uFF1F": "Want to learn more about Gecho?",
    "\u53EF\u8BBF\u95EE\u5B98\u7F51\u4E86\u89E3\u4EA7\u54C1\u4E0E\u652F\u6301\u4FE1\u606F\uFF1B\u8FDE\u63A5\u95EE\u9898\u4E5F\u53EF\u5728\u6B64\u9875\u91CD\u65B0\u68C0\u6D4B\u3002": "Visit the website for product and support information, or check the connection again here.",
    "\u8BBF\u95EE\u5B98\u7F51": "Visit website",
    "\u4F7F\u7528\u6559\u7A0B": "User guide",
    "\u9690\u79C1\u4F18\u5148\uFF0C\u4F60\u7684\u6D4F\u89C8\u5668\u7531\u4F60\u638C\u63A7": "Privacy first \u2014 your browser stays under your control",
    "Gecho \u901A\u8FC7\u672C\u5730 Bridge \u8FDE\u63A5\u4F60\u7684\u6D4F\u89C8\u5668\uFF0C\u7EDD\u4E0D\u8BFB\u53D6\u6216\u4FDD\u5B58\u8D26\u53F7\u5BC6\u7801\uFF1B\u6D4F\u89C8\u5668\u6570\u636E\u4EC5\u5728\u4F60\u6388\u6743\u7684\u4EFB\u52A1\u8303\u56F4\u5185\u5904\u7406\u3002": "Gecho connects to your browser through a local Bridge. We never read or store your account passwords, and browser data is handled only within the tasks you authorize.",
    "\u5173\u4E8E Gecho": "About Gecho",
    "\u5B98\u7F51": "Website",
    "\u9690\u79C1\u653F\u7B56": "Privacy Policy",
    "TikTok \u641C\u7D22\u4EFB\u52A1": "TikTok search task",
    "TikTok \u89C6\u9891\u641C\u7D22\u4EFB\u52A1": "TikTok video search task",
    "Amazon \u641C\u7D22\u4EFB\u52A1": "Amazon search task",
    "X \u641C\u7D22\u4EFB\u52A1": "X search task",
    "\u5E73\u53F0\u641C\u7D22\u4EFB\u52A1": "Platform search task",
    "\u6D4F\u89C8\u5668\u5DF2\u8FDE\u63A5": "Browser connected",
    "\u7B49\u5F85\u6269\u5C55": "Waiting for extension",
    "\u6D4F\u89C8\u5668\u5DF2<em>\u51C6\u5907\u5C31\u7EEA</em>": "Browser is <em>ready</em>",
    "Gecho \u6269\u5C55\u5DF2\u8FDE\u63A5\u3002Bridge \u6B63\u5728\u6253\u5F00\u4EFB\u52A1\u9875\u9762\u5E76\u7EE7\u7EED\u5F53\u524D\u64CD\u4F5C\u3002": "Gecho extension connected. Bridge is opening the task page and continuing your task.",
    "\u8FDE\u63A5\u5DF2\u786E\u8BA4\uFF0C\u5F53\u524D\u4EFB\u52A1\u5C06\u81EA\u52A8\u7EE7\u7EED\u3002": "Connection confirmed. Your current task will continue automatically.",
    "\u8BF7\u5728\u5B98\u65B9\u5546\u5E97\u5B8C\u6210\u5B89\u88C5\uFF0C\u5E76\u4FDD\u6301\u6D4F\u89C8\u5668\u7A97\u53E3\u6253\u5F00\u3002": "Finish the installation in the official store and keep this browser window open.",
    "Bridge \u6B63\u5728\u542F\u52A8\u6D4F\u89C8\u5668\u5E76\u68C0\u6D4B\u6269\u5C55\u3002": "Bridge is starting the browser and checking the extension.",
    "\u6269\u5C55\u5DF2\u8FDE\u63A5": "Extension connected",
    "\u6B63\u5728\u6253\u5F00\u4EFB\u52A1\u9875\u9762\u5E76\u7EE7\u7EED\u6267\u884C\u3002": "Opening the task page and continuing.",
    "\u5DF2\u9009\u62E9 ": "Selected ",
    "\uFF0C\u8BF7\u4F7F\u7528\u6B64\u6D4F\u89C8\u5668\u5B8C\u6210\u5B89\u88C5\u3002": ", use this browser to complete the installation.",
    "\u5DF2\u6253\u5F00\u5B98\u65B9\u6269\u5C55\u5546\u5E97\uFF0C\u8BF7\u786E\u8BA4\u5B89\u88C5\u3002": "The official extension store is open. Confirm the installation.",
    "\u68C0\u6D4B\u6210\u529F\uFF1A\u6269\u5C55\u5DF2\u8FDE\u63A5\u3002": "Connection successful: extension connected.",
    "\u6682\u672A\u68C0\u6D4B\u5230\u6269\u5C55\uFF0C\u8BF7\u5B8C\u6210\u5B89\u88C5\u6216\u786E\u8BA4\u6269\u5C55\u5DF2\u542F\u7528\u3002": "Extension not detected yet. Finish installation or make sure it is enabled.",
    "\u6682\u65F6\u65E0\u6CD5\u8FDE\u63A5 Bridge\uFF0C\u8BF7\u4FDD\u6301\u6B64\u9875\u9762\u6253\u5F00\u540E\u91CD\u8BD5\u3002": "Bridge is temporarily unavailable. Keep this page open and try again."
  };
  return Object.entries(replacements).sort((a, b) => b[0].length - a[0].length).reduce((result, [source, target]) => result.split(source).join(target), html);
}
var server = http.createServer(async (req, res) => {
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  const rejection = rejectLocalRequest(req);
  if (rejection) {
    return sendJson(res, { error: rejection }, 403);
  }
  applyScheduledApiCors(req, res);
  if (req.method === "OPTIONS") {
    res.statusCode = 204;
    return res.end();
  }
  if (req.method === "GET" && req.url === ONBOARDING_PATH) {
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    const locale = getOnboardingLocale(req.headers["accept-language"]);
    return res.end(applyOnboardingStateCopy(applyOnboardingLocale(applyOnboardingCopy(applyOnboardingFooter(applyOnboardingLogo(renderOnboardingPage()))), locale), locale));
  }
  if (req.method === "GET" && req.url === "/onboarding/status") {
    const locale = getOnboardingLocale(req.headers["accept-language"]);
    const preferredBrowser = normalizeBrowserName(onboardingRuntime.browser) || getBrowserToLaunch();
    const connected = !!getOpenExtensionConnection(preferredBrowser);
    const stage = connected ? "ready" : onboardingRuntime.stage;
    const messages = ONBOARDING_STATUS_MESSAGES[locale];
    return res.end(JSON.stringify({
      stage,
      locale,
      browser: preferredBrowser || null,
      extensionConnected: connected,
      action: onboardingRuntime.action || null,
      storeUrl: getExtensionStoreUrl(preferredBrowser),
      websiteUrl: GECHO_WEBSITE_URL || null,
      tutorialUrl: GECHO_TUTORIAL_URL || null,
      onboardingAutoOpenedAt: onboardingRuntime.onboardingAutoOpenedAt || null,
      message: messages[stage] || "\u6B63\u5728\u51C6\u5907\u6D4F\u89C8\u5668\u73AF\u5883\u2026",
      updatedAt: onboardingRuntime.updatedAt
    }));
  }
  if (req.method === "POST" && req.url === "/onboarding/open-store") {
    const browser = normalizeBrowserName(onboardingRuntime.browser) || getBrowserToLaunch();
    const url = getExtensionStoreUrl(browser);
    let result;
    try {
      const child = openExternalUrl(url, browser);
      child.unref();
      lastStoreOpenAt = Date.now();
      const state = loadOnboardingState();
      persistOnboardingState({ storeOpenedAt: lastStoreOpenAt, storeUrl: url, browser, storeOpenCount: Number(state.storeOpenCount || 0) + 1 });
      traceBridgeEvent("extension_store_opened_by_user", { browser, url });
      result = { opened: true, url };
    } catch (e) {
      result = { opened: false, reason: e.message, url };
    }
    return res.end(JSON.stringify({ success: !!result.url, ...result }));
  }
  if (req.method === "POST" && req.url === "/onboarding/recheck") {
    const browser = normalizeBrowserName(onboardingRuntime.browser) || getBrowserToLaunch();
    const connection = getOpenExtensionConnection(browser);
    if (connection) updateOnboardingRuntime({ stage: "ready", browser: connection.browser });
    return res.end(JSON.stringify({ extensionConnected: !!connection, browser, stage: connection ? "ready" : onboardingRuntime.stage }));
  }
  if (req.method === "GET" && req.url === "/ping") {
    return res.end(JSON.stringify({
      status: "ok",
      serviceProtocolVersion: SERVICE_PROTOCOL_VERSION,
      packageVersion: packageJson.version,
      pid: process.pid,
      cwd: process.cwd(),
      servicePath: __filename,
      startedAt: SERVICE_STARTED_AT,
      sourceMtimeMs: getServiceSourceMtimeMs(),
      dataDir: JOBS_DIR,
      extensionConnected: isExtensionConnected(),
      activeTasks: countActiveTasks(),
      userAction: findUserAction(pendingRequests.values()),
      monitors: monitorRuntime.summary(),
      lastConnectedBrowser: lastBrowserConnection?.browser || null,
      lastConnectedProfile: lastBrowserConnection?.profileId || null,
      extensionOnboarding: loadOnboardingState(),
      onboardingAutoOpen: {
        enabled: AUTO_OPEN_ONBOARDING_ON_FIRST_START,
        openedAt: loadOnboardingState().onboardingAutoOpenedAt || null
      },
      autoBrowserLaunch: {
        enabled: AUTO_LAUNCH_BROWSER,
        browser: getBrowserToLaunch() || null
      },
      scheduler: {
        total: scheduledTaskStore?.list().length || 0,
        enabled: scheduledTaskStore?.list().filter((task) => task.enabled).length || 0,
        nextRunAt: scheduledTaskScheduler?.getNextRunAt() || null,
        triggerAction: "start_flywheel_task"
      },
      bridgeTrace: bridgeTrace.slice(-30)
    }));
  }
  const requestUrl = new URL(req.url, `http://${req.headers.host || "127.0.0.1"}`);
  const scheduledPath = requestUrl.pathname;
  if (isScheduledPath(scheduledPath) && !requireScheduledApiAccess(req, res)) return;
  if (req.method === "GET" && scheduledPath === "/scheduled-jobs") {
    const jobs = scheduledTaskStore.list().sort((a, b) => (Date.parse(a.nextRunAt || "") || Number.MAX_SAFE_INTEGER) - (Date.parse(b.nextRunAt || "") || Number.MAX_SAFE_INTEGER)).map(getPublicScheduledTask);
    return sendJson(res, { jobs });
  }
  const scheduledUpsertPath = scheduledPath.match(/^\/scheduled-jobs\/task-ref\/([^/]+)$/);
  if (req.method === "PUT" && scheduledUpsertPath) {
    try {
      const payload = await readJsonBody(req);
      const taskRef = decodeURIComponent(scheduledUpsertPath[1]);
      if (payload.taskRef !== void 0 && String(payload.taskRef) !== taskRef) {
        return sendJson(res, { error: "taskRef in path and body must match" }, 400);
      }
      const result = scheduledTaskStore.upsert({ ...payload, taskRef });
      scheduledTaskScheduler.arm();
      return sendJson(res, {
        success: true,
        created: result.created,
        job: getPublicScheduledTask(result.job)
      }, result.created ? 201 : 200);
    } catch (error) {
      const statusCode = ["SCHEDULED_TASK_EXISTS", "SCHEDULED_TASK_ID_EXISTS"].includes(error.code) ? 409 : 400;
      return sendJson(res, { error: error.message, code: error.code || "INVALID_SCHEDULED_TASK" }, statusCode);
    }
  }
  if (req.method === "POST" && scheduledPath === "/scheduled-jobs") {
    try {
      const job = scheduledTaskStore.create(await readJsonBody(req));
      scheduledTaskScheduler.arm();
      return sendJson(res, { success: true, job: getPublicScheduledTask(job) }, 201);
    } catch (error) {
      const statusCode = ["SCHEDULED_TASK_EXISTS", "SCHEDULED_TASK_ID_EXISTS"].includes(error.code) ? 409 : 400;
      return sendJson(res, { error: error.message, code: error.code || "INVALID_SCHEDULED_TASK" }, statusCode);
    }
  }
  const scheduledRunsPath = scheduledPath.match(/^\/scheduled-jobs\/([^/]+)\/runs$/);
  if (req.method === "GET" && scheduledRunsPath) {
    const job = scheduledTaskStore.get(decodeURIComponent(scheduledRunsPath[1]));
    if (!job) return sendJson(res, { error: "Scheduled task not found" }, 404);
    return sendJson(res, { runs: Array.isArray(job.runs) ? job.runs.slice().reverse() : [] });
  }
  const scheduledRunNowPath = scheduledPath.match(/^\/scheduled-jobs\/([^/]+)\/run$/);
  if (req.method === "POST" && scheduledRunNowPath) {
    const id = decodeURIComponent(scheduledRunNowPath[1]);
    try {
      const result = await scheduledTaskScheduler.runNow(id);
      const failed = result?.run?.status === "failed";
      return sendJson(res, {
        success: !failed,
        job: getPublicScheduledTask(result.task),
        run: result.run
      }, failed ? 502 : 200);
    } catch (error) {
      const statusCode = error.code === "SCHEDULED_TASK_NOT_FOUND" ? 404 : error.code === "SCHEDULED_TASK_RUNNING" ? 409 : 400;
      return sendJson(res, { error: error.message, code: error.code || "SCHEDULED_RUN_FAILED" }, statusCode);
    }
  }
  const scheduledJobPath = scheduledPath.match(/^\/scheduled-jobs\/([^/]+)$/);
  if (req.method === "GET" && scheduledJobPath) {
    const job = scheduledTaskStore.get(decodeURIComponent(scheduledJobPath[1]));
    if (!job) return sendJson(res, { error: "Scheduled task not found" }, 404);
    return sendJson(res, getPublicScheduledTask(job));
  }
  if (req.method === "PATCH" && scheduledJobPath) {
    const id = decodeURIComponent(scheduledJobPath[1]);
    try {
      const job = scheduledTaskStore.update(id, await readJsonBody(req));
      if (!job) return sendJson(res, { error: "Scheduled task not found" }, 404);
      scheduledTaskScheduler.arm();
      return sendJson(res, { success: true, job: getPublicScheduledTask(job) });
    } catch (error) {
      const statusCode = error.code === "SCHEDULED_TASK_EXISTS" ? 409 : 400;
      return sendJson(res, { error: error.message, code: error.code || "INVALID_SCHEDULED_TASK" }, statusCode);
    }
  }
  if (req.method === "DELETE" && scheduledJobPath) {
    const id = decodeURIComponent(scheduledJobPath[1]);
    try {
      const removed = scheduledTaskStore.remove(id);
      if (!removed) return sendJson(res, { error: "Scheduled task not found" }, 404);
      scheduledTaskScheduler.arm();
      return sendJson(res, { success: true, id });
    } catch (error) {
      return sendJson(res, { error: error.message, code: "SCHEDULED_TASK_DELETE_FAILED" }, 500);
    }
  }
  if (await monitorRuntime.handleRequest(req, res, { pathname: requestUrl.pathname, readJsonBody, sendJson })) return;
  if (req.method === "GET" && req.url === "/collect-stats") {
    const connection = getOpenExtensionConnection();
    if (!connection) return sendJson(res, { error: "Browser extension is not connected" }, 503);
    const requestId = `stats-${Date.now()}-${requestIdCounter++}`;
    const result = await requestExtension({ connection, action: "get_collect_stats", params: {}, requestId, limitMs: STATS_TIMEOUT_MS });
    return result.errorCode ? sendJson(res, { error: result.errorMessage || result.errorCode }, 502) : sendJson(res, result.data);
  }
  if (req.method === "POST" && (req.url === "/shutdown" || req.url === "/shutdown?force=1")) {
    const activeTasks = countActiveTasks();
    if (activeTasks > 0 && req.url === "/shutdown") {
      return sendJson(res, { error: `Bridge is running ${activeTasks} task(s)`, errorCode: "BRIDGE_BUSY", activeTasks }, 409);
    }
    res.end(JSON.stringify({ status: "ok", message: "shutdown accepted" }));
    setTimeout(() => gracefulShutdown("remote_shutdown"), 20).unref?.();
    return;
  }
  if (req.method === "GET" && req.url.startsWith("/async-status")) {
    try {
      const url = new URL(req.url, `http://${req.headers.host}`);
      const jobId = url.searchParams.get("jobId");
      if (!jobId) {
        res.statusCode = 404;
        return res.end(JSON.stringify({ error: "Job not found" }));
      }
      let job = asyncJobs.get(jobId);
      if (!job) {
        const diskJob = getJobFromDisk(jobId);
        if (diskJob) {
          console.log(`\u267B\uFE0F /async-status fallback hit disk for jobId=${jobId}`);
          asyncJobs.set(jobId, diskJob);
          job = diskJob;
        }
      }
      if (!job) {
        res.statusCode = 404;
        return res.end(JSON.stringify({ error: "Job not found" }));
      }
      const hydratedJob = hydrateJobWithDataFromFile(job);
      return res.end(JSON.stringify(hydratedJob));
    } catch (e) {
      res.statusCode = 500;
      return res.end(JSON.stringify({ error: e.message }));
    }
  }
  if (req.method === "POST" && req.url === "/async-action") {
    if (shuttingDown) {
      res.statusCode = 503;
      return res.end(JSON.stringify({ error: "Service is shutting down" }));
    }
    try {
      const payload = await readJsonBody(req);
      const action = payload.action;
      if (!action) {
        res.statusCode = 400;
        return res.end(JSON.stringify({ error: "Missing action" }));
      }
      if (action === "batch_collect") {
        const { jobId: jobId2, savePath } = startBatchJob(payload);
        return res.end(JSON.stringify({ success: true, jobId: jobId2, savePath }));
      }
      const jobId = `job-${Date.now()}-${requestIdCounter++}`;
      const connection = await traceExtensionConnection(action, jobId + ":a1");
      if (!connection.connected) {
        res.statusCode = 503;
        return res.end(JSON.stringify({ error: extensionConnectionError(connection) }));
      }
      console.log(`\u{1F680} Dispatching ASYNC action: [${action}], jobId: ${jobId}`);
      const { action: _a, ...params } = payload;
      const { savePath: anticipatedSavePath, warning: saveWarning } = resolveResultTarget({ saveDir: payload.save_dir, dataDir: JOBS_DIR, fileName: resultFileName(action, params) });
      asyncJobs.set(jobId, {
        status: "running",
        stage: "queued",
        action,
        query: params.query || "",
        params,
        startTime: Date.now(),
        createdAt: Date.now(),
        retryCount: 0,
        attempt: 0,
        lastUpdateAt: Date.now(),
        anticipatedSavePath,
        saveWarning,
        events: []
      });
      schedulePersistAsyncJobs();
      appendJobEvent(jobId, "job_created", { action });
      runAsyncAttempt({ jobId, action, params, payload, attempt: 1 });
      return res.end(JSON.stringify({ success: true, jobId, savePath: anticipatedSavePath }));
    } catch (e) {
      return sendJson(res, { error: e.message }, BODY_ERROR_STATUS[e.code] || 500);
    }
  }
  if (req.method === "POST" && (req.url === "/search" || req.url === "/action")) {
    if (shuttingDown) {
      res.statusCode = 503;
      return res.end(JSON.stringify({ error: "Service is shutting down" }));
    }
    let bridgeBrowserSessionId = "";
    const requestId = `svc-${Date.now()}-${requestIdCounter++}`;
    try {
      const payload = await readJsonBody(req);
      const action = payload.action;
      if (action && !STATUS_ACTIONS.has(action)) activeCollections.add(requestId);
      if (!action) {
        res.statusCode = 400;
        return res.end(JSON.stringify({ error: "Missing action" }));
      }
      const connection = await traceExtensionConnection(action, requestId);
      if (!connection.connected) {
        res.statusCode = 503;
        return res.end(JSON.stringify({ error: extensionConnectionError(connection) }));
      }
      bridgeBrowserSessionId = retainBridgeOwnedBrowser(connection.launch?.bridgeBrowserSessionId, connection.browser);
      console.log(`\u{1F680} Dispatching action: [${action}]`);
      lastDispatchedRequestId = requestId;
      traceBridgeEvent("action_dispatched", { action, requestId, async: false });
      const { action: _a, ...params } = payload;
      const result = await requestExtension({ connection, action, params, requestId, limitMs: SYNC_ATTEMPT_TIMEOUT_MS });
      const actionResult = normalizeActionResult(result);
      const resultData = actionResult.data;
      const resultMetadata = getActionResultMetadata(actionResult);
      const businessError = resultData && typeof resultData === "object" && !Array.isArray(resultData) ? resultData.error : "";
      const hardFailure = isHardActionResultFailure(actionResult) || !!businessError;
      let savePath = "";
      let saveWarning = "";
      const historyPath = hardFailure ? "" : await keepHistory(action, params, actionResult);
      if (!hardFailure && Array.isArray(resultData) && resultData.length > 0) {
        try {
          const target = resolveResultTarget({ saveDir: payload.save_dir, dataDir: JOBS_DIR, fileName: resultFileName(action, params) });
          fs.mkdirSync(path.dirname(target.savePath), { recursive: true });
          fs.writeFileSync(target.savePath, JSON.stringify(resultData, null, 2), "utf8");
          savePath = target.savePath;
          saveWarning = target.warning;
        } catch (e) {
          saveWarning = e.message;
        }
      }
      const response = {
        success: !hardFailure,
        data: resultData,
        ...resultMetadata,
        savePath,
        saveWarning,
        historyPath
      };
      if (hardFailure) {
        response.error = actionResult.errorMessage || actionResult.errorCode || businessError || "Bridge action failed";
      }
      res.end(JSON.stringify(response));
      releaseBridgeOwnedBrowser(bridgeBrowserSessionId, "sync_action_finished");
    } catch (e) {
      releaseBridgeOwnedBrowser(bridgeBrowserSessionId, "sync_action_failed");
      sendJson(res, { error: e.message }, BODY_ERROR_STATUS[e.code] || 500);
    } finally {
      activeCollections.delete(requestId);
    }
  } else {
    res.statusCode = 404;
    res.end(JSON.stringify({ error: "Not found" }));
  }
});
wss.once("listening", () => server.listen(HTTP_PORT, "127.0.0.1", () => {
  console.log(`\u{1F680} TikTok Bridge Service Layer is running:`);
  console.log(`   - WebSocket (Extension): ws://127.0.0.1:${WS_PORT}`);
  console.log(`   - HTTP API (Client): http://127.0.0.1:${HTTP_PORT}`);
  const startupOnboardingTimer = setTimeout(() => {
    try {
      const result = maybeOpenOnboardingOnFirstStart();
      if (result.opened) {
        console.log(`\u{1F9ED} First-start onboarding opened in ${result.browser || "the selected browser"}`);
      } else if (result.reason !== "already_opened") {
        console.log(`\u2139\uFE0F First-start onboarding not opened: ${result.reason}`);
      }
    } catch (e) {
      console.warn(`Failed to open first-start onboarding: ${e.message}`);
    }
  }, 250);
  startupOnboardingTimer.unref?.();
}));
process.on("SIGTERM", () => gracefulShutdown("sigterm"));
process.on("SIGINT", () => gracefulShutdown("sigint"));
