const fs = require('fs');
const path = require('path');

function tokenize(code) {
  const tokens = [];
  let i = 0;
  const n = code.length;

  while (i < n) {
    const ch = code[i];
    const next = i + 1 < n ? code[i + 1] : '';

    if (ch === '/' && next === '/') {
      let start = i;
      i += 2;
      while (i < n && code[i] !== '\n') i++;
      tokens.push({ type: 'comment_line', value: code.slice(start, i) });
      continue;
    }

    if (ch === '/' && next === '*') {
      let start = i;
      i += 2;
      while (i < n && !(code[i] === '*' && code[i + 1] === '/')) i++;
      i += 2;
      tokens.push({ type: 'comment_block', value: code.slice(start, i) });
      continue;
    }

    if (ch === '\'' || ch === '"') {
      const quote = ch;
      let start = i;
      i++;
      while (i < n) {
        if (code[i] === '\\') {
          i += 2;
        } else if (code[i] === quote) {
          i++;
          break;
        } else {
          i++;
        }
      }
      tokens.push({ type: 'string', quote, raw: code.slice(start, i) });
      continue;
    }

    if (ch === '`') {
      let start = i;
      i++;
      let hasExpr = false;
      while (i < n) {
        if (code[i] === '\\') {
          i += 2;
        } else if (code[i] === '$' && code[i + 1] === '{') {
          hasExpr = true;
          let braceDepth = 1;
          i += 2;
          while (i < n && braceDepth > 0) {
            if (code[i] === '{') braceDepth++;
            else if (code[i] === '}') braceDepth--;
            else if (code[i] === '\'' || code[i] === '"' || code[i] === '`') {
              const q = code[i];
              i++;
              while (i < n && code[i] !== q) {
                if (code[i] === '\\') i++;
                i++;
              }
            }
            i++;
          }
        } else if (code[i] === '`') {
          i++;
          break;
        } else {
          i++;
        }
      }
      tokens.push({ type: hasExpr ? 'template_expr' : 'template_plain', raw: code.slice(start, i) });
      continue;
    }

    if (ch === '/') {
      let isRegex = false;
      let lastToken = null;
      for (let j = tokens.length - 1; j >= 0; j--) {
        if (tokens[j].type !== 'comment_line' && tokens[j].type !== 'comment_block' && tokens[j].type !== 'whitespace') {
          lastToken = tokens[j];
          break;
        }
      }
      if (!lastToken) {
        isRegex = true;
      } else if (lastToken.type === 'punct') {
        const p = lastToken.value;
        if (['(', '[', '{', ',', ';', ':', '=', '!', '&', '|', '?', '+', '-', '~', '^', '*', '%'].includes(p)) {
          isRegex = true;
        }
      } else if (lastToken.type === 'word') {
        const w = lastToken.value;
        if (['return', 'case', 'typeof', 'delete', 'void', 'throw', 'instanceof', 'in', 'do', 'else'].includes(w)) {
          isRegex = true;
        }
      }

      if (isRegex) {
        let start = i;
        i++;
        let inClass = false;
        while (i < n) {
          if (code[i] === '\\') {
            i += 2;
          } else if (code[i] === '[') {
            inClass = true;
            i++;
          } else if (code[i] === ']' && inClass) {
            inClass = false;
            i++;
          } else if (code[i] === '/' && !inClass) {
            i++;
            while (i < n && /[a-z]/i.test(code[i])) i++;
            break;
          } else {
            i++;
          }
        }
        tokens.push({ type: 'regex', raw: code.slice(start, i) });
        continue;
      }
    }

    if (/\s/.test(ch)) {
      let start = i;
      while (i < n && /\s/.test(code[i])) i++;
      tokens.push({ type: 'whitespace', value: code.slice(start, i) });
      continue;
    }

    if (/[a-zA-Z0-9_$]/.test(ch)) {
      let start = i;
      while (i < n && /[a-zA-Z0-9_$]/.test(code[i])) i++;
      tokens.push({ type: 'word', value: code.slice(start, i) });
      continue;
    }

    tokens.push({ type: 'punct', value: ch });
    i++;
  }

  return tokens;
}

function obfuscateFile(sourceCode, options = {}) {
  const tokens = tokenize(sourceCode);
  const stringPool = [];
  const stringMap = new Map();

  function xorEncrypt(str) {
    let out = '';
    for (let i = 0; i < str.length; i++) {
      out += String.fromCharCode(str.charCodeAt(i) ^ (0x3d + (i % 5)));
    }
    return Buffer.from(out, 'binary').toString('base64');
  }

  function getPoolIndex(val) {
    if (stringMap.has(val)) {
      return stringMap.get(val);
    }
    const idx = stringPool.length;
    stringPool.push(xorEncrypt(val));
    stringMap.set(val, idx);
    return idx;
  }

  const funcName = options.funcName || '_0xdec' + Math.floor(Math.random() * 0xffff).toString(16);
  const poolName = options.poolName || '_0xarr' + Math.floor(Math.random() * 0xffff).toString(16);

  // Rebuild token stream
  const outTokens = [];

  for (let idx = 0; idx < tokens.length; idx++) {
    const t = tokens[idx];

    // Strip comments
    if (t.type === 'comment_line' || t.type === 'comment_block') {
      outTokens.push({ type: 'whitespace', value: '\n' });
      continue;
    }

    if (t.type === 'string' || t.type === 'template_plain') {
      let strVal;
      try {
        if (t.type === 'template_plain') {
          // Plain template literal without expr
          strVal = new Function('return ' + t.raw)();
        } else {
          strVal = new Function('return ' + t.raw)();
        }
      } catch (e) {
        // Fallback: strip quotes
        strVal = t.raw.slice(1, -1);
      }

      // Check if this string is an object key:
      // Look ahead for ':'
      let nextNonWs = null;
      for (let k = idx + 1; k < tokens.length; k++) {
        if (tokens[k].type !== 'whitespace' && tokens[k].type !== 'comment_line' && tokens[k].type !== 'comment_block') {
          nextNonWs = tokens[k];
          break;
        }
      }
      // Look behind for '{' or ','
      let prevNonWs = null;
      for (let k = idx - 1; k >= 0; k--) {
        if (tokens[k].type !== 'whitespace' && tokens[k].type !== 'comment_line' && tokens[k].type !== 'comment_block') {
          prevNonWs = tokens[k];
          break;
        }
      }

      const isObjectKey = nextNonWs && nextNonWs.value === ':' && prevNonWs && (prevNonWs.value === '{' || prevNonWs.value === ',');
      const poolIdx = getPoolIndex(strVal);
      const hexIdx = '0x' + poolIdx.toString(16);

      if (isObjectKey) {
        outTokens.push({ type: 'word', value: `[${funcName}(${hexIdx})]` });
      } else {
        outTokens.push({ type: 'word', value: `${funcName}(${hexIdx})` });
      }
      continue;
    }

    outTokens.push(t);
  }

  // Generate decoder header
  const header = `/**
 * AutoTicket Enterprise v2 - Protected Extension Core
 * (C) Tan Hung Phat - All Rights Reserved.
 */
const ${poolName} = ${JSON.stringify(stringPool)};
const ${funcName} = (function() {
  const _cache = {};
  return function(_idx) {
    if (_cache[_idx] !== undefined) return _cache[_idx];
    const _item = ${poolName}[_idx];
    if (!_item) return '';
    const _raw = typeof atob === 'function' ? atob(_item) : Buffer.from(_item, 'base64').toString('binary');
    let _out = '';
    for (let _i = 0; _i < _raw.length; _i++) {
      _out += String.fromCharCode(_raw.charCodeAt(_i) ^ (0x3d + (_i % 5)));
    }
    _cache[_idx] = _out;
    return _out;
  };
})();
`;

  return header + outTokens.map(t => t.raw || t.value).join('');
}

// Build and test both files
const bgSrc = fs.readFileSync(path.join(__dirname, '../extension/background.src.js'), 'utf8');
const bgObf = obfuscateFile(bgSrc, { funcName: '_0x4a12', poolName: '_0x1b9f' });
fs.writeFileSync(path.join(__dirname, '../extension/background.js'), bgObf, 'utf8');
console.log('Obfuscated background.js created! Size:', bgObf.length);

const ctSrc = fs.readFileSync(path.join(__dirname, '../extension/content.src.js'), 'utf8');
const ctObf = obfuscateFile(ctSrc, { funcName: '_0x7c3e', poolName: '_0x5d21' });
fs.writeFileSync(path.join(__dirname, '../extension/content.js'), ctObf, 'utf8');
console.log('Obfuscated content.js created! Size:', ctObf.length);
