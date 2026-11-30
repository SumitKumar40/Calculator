'use strict';

/*
 * A calculation is stored as a list of tokens, for example:
 *   12 + (−3 × 4)  ->  ['12', '+', '(', 'neg', '3', '*', '4', ')']
 * 'neg' is a minus sign that makes a value negative, which keeps it separate
 * from the subtraction operator. Number tokens themselves are never negative.
 */

const MAX_DIGITS = 15;
const MAX_ENTRIES = 50;
const OPERATORS = ['+', '-', '*', '/'];
const SYMBOLS = { '+': '+', '-': '−', '*': '×', '/': '÷', neg: '−' };

// Indian visitors see 1,00,000. Everyone else sees 100,000.
const LOCALE = /-IN$/i.test(navigator.language) ? 'en-IN' : 'en-US';

const $ = (id) => document.getElementById(id);

/* ---------- Maths ---------- */

const isNumber = (token) => token !== undefined && /^[\d.]/.test(token);
const isOperator = (token) => OPERATORS.includes(token);
/** True when a value is complete, so an operator can follow it. */
const endsValue = (token) => isNumber(token) || token === ')' || token === '%';

/**
 * Works out a list of tokens. Multiplication and division come before addition
 * and subtraction. After + or −, a percentage is taken of the amount before it,
 * so 200 + 10% is 220. Anywhere else, 10% simply means 0.1.
 */
function evaluate(tokens) {
  let position = 0;

  function parseSum() {
    let total = parseProduct().value;
    while (tokens[position] === '+' || tokens[position] === '-') {
      const operator = tokens[position++];
      const right = parseProduct();
      const amount = right.isPercent ? total * right.value : right.value;
      total = operator === '+' ? total + amount : total - amount;
    }
    return total;
  }

  function parseProduct() {
    let result = parseSigned();
    while (tokens[position] === '*' || tokens[position] === '/') {
      const operator = tokens[position++];
      const right = parseSigned().value;
      if (operator === '/' && right === 0) throw new Error('Can’t divide by zero');
      const value = operator === '*' ? result.value * right : result.value / right;
      result = { value, isPercent: false };
    }
    return result;
  }

  function parseSigned() {
    if (tokens[position] === 'neg') {
      position++;
      const { value, isPercent } = parseSigned();
      return { value: -value, isPercent };
    }
    return parseValue();
  }

  function parseValue() {
    let value;
    const token = tokens[position++];
    if (token === '(') {
      value = parseSum();
      if (tokens[position++] !== ')') throw new Error('Check the brackets');
    } else if (isNumber(token)) {
      value = Number(token);
    } else {
      throw new Error('Incomplete sum');
    }

    let isPercent = false;
    while (tokens[position] === '%') {
      position++;
      value /= 100;
      isPercent = true;
    }
    return { value, isPercent };
  }

  const value = parseSum();
  if (position !== tokens.length) throw new Error('Incomplete sum');
  if (!Number.isFinite(value)) throw new Error('Number too large');

  // Rounding to 12 digits hides binary rounding errors: 0.1 + 0.2 gives 0.3.
  // Whole numbers that JavaScript stores exactly are kept in full.
  if (Number.isSafeInteger(value)) return value === 0 ? 0 : value;
  return Number(value.toPrecision(12));
}

/** Tidies numbers like "12.", drops anything unfinished at the end and closes brackets. */
function completeTokens(tokens) {
  const result = tokens.map((token) => token.replace(/[.]$/, ''));
  while (result.length && !endsValue(result.at(-1))) result.pop();
  for (let open = countOpenBrackets(result); open > 0; open--) result.push(')');
  return result;
}

function countOpenBrackets(tokens) {
  return tokens.reduce((open, token) => {
    if (token === '(') return open + 1;
    if (token === ')') return open - 1;
    return open;
  }, 0);
}

function valueToTokens(value) {
  return value < 0 ? ['neg', String(-value)] : [String(value)];
}

/* ---------- Text formatting ---------- */

function formatNumber(token) {
  // Very large or small answers, such as 1.5e+21
  if (token.includes('e')) {
    const [base, exponent] = token.split('e');
    return `${base} × 10^${Number(exponent)}`.replace('-', '−');
  }
  const [whole, decimals] = token.split('.');
  const grouped = BigInt(whole || '0').toLocaleString(LOCALE);
  return decimals === undefined ? grouped : `${grouped}.${decimals}`;
}

function formatTokens(tokens) {
  return tokens.map((token) => {
    if (isOperator(token)) return ` ${SYMBOLS[token]} `;
    if (token === 'neg') return SYMBOLS.neg;
    if (!isNumber(token)) return token;
    const text = formatNumber(token);
    // Keeps 2 × 10^21 as one value when it's part of a longer sum
    return token.includes('e') && tokens.length > 1 ? `(${text})` : text;
  }).join('');
}

/* ---------- State ---------- */

const state = {
  tokens: [],
  trace: '', // the finished sum shown above its answer
  isResult: false, // true straight after "=", until another key is pressed
  error: '',
};

let tape = loadHistory();

function loadHistory() {
  try {
    const saved = JSON.parse(localStorage.getItem('calculator-tape'));
    if (!Array.isArray(saved)) return [];
    return saved
      .filter((entry) => entry && typeof entry.sum === 'string' && Number.isFinite(entry.value))
      .slice(0, MAX_ENTRIES);
  } catch {
    return [];
  }
}

function saveHistory() {
  try { localStorage.setItem('calculator-tape', JSON.stringify(tape)); } catch { /* storage unavailable */ }
}

/* ---------- Key actions ---------- */

/** Call before typing a new value: it replaces an answer that's still showing. */
function startFreshAfterResult() {
  if (state.isResult) state.tokens = [];
}

function inputDigit(digit) {
  startFreshAfterResult();
  const { tokens } = state;
  const last = tokens.at(-1);

  if (isNumber(last)) {
    if (last.includes('e') || last.replace('.', '').length >= MAX_DIGITS) return;
    tokens[tokens.length - 1] = last === '0' ? digit : last + digit;
    return;
  }
  if (endsValue(last)) tokens.push('*'); // (2)3 means (2) × 3
  tokens.push(digit);
}

function inputPoint() {
  startFreshAfterResult();
  const { tokens } = state;
  const last = tokens.at(-1);

  if (isNumber(last)) {
    if (!last.includes('.') && !last.includes('e')) tokens[tokens.length - 1] = `${last}.`;
    return;
  }
  if (endsValue(last)) tokens.push('*');
  tokens.push('0.');
}

function inputOperator(operator) {
  const { tokens } = state;
  const last = tokens.at(-1);

  if (endsValue(last)) {
    tokens.push(operator);
    return;
  }

  // A minus sign at the start, or after ( × ÷, makes the next value negative.
  if (operator === '-') {
    if (last === 'neg') return;
    if (last === undefined || last === '(' || last === '*' || last === '/') {
      tokens.push('neg');
      return;
    }
  }

  // Otherwise the new operator replaces the one just pressed.
  if (last === 'neg') tokens.pop();
  if (isOperator(tokens.at(-1))) tokens[tokens.length - 1] = operator;
}

function inputOpenBracket() {
  startFreshAfterResult();
  if (endsValue(state.tokens.at(-1))) state.tokens.push('*'); // 2(3) means 2 × (3)
  state.tokens.push('(');
}

function inputCloseBracket() {
  const { tokens } = state;
  if (endsValue(tokens.at(-1)) && countOpenBrackets(tokens) > 0) tokens.push(')');
}

function inputPercent() {
  if (endsValue(state.tokens.at(-1))) state.tokens.push('%');
}

/** Makes the last value negative, or positive again. */
function toggleSign() {
  const { tokens } = state;
  let start = tokens.length;

  if (endsValue(tokens.at(-1))) {
    start--;
    while (tokens[start] === '%') start--;
    if (tokens[start] === ')') {
      for (let depth = 1; depth > 0;) {
        start--;
        if (tokens[start] === ')') depth++;
        if (tokens[start] === '(') depth--;
      }
    }
  }

  if (tokens[start - 1] === 'neg') tokens.splice(start - 1, 1);
  else tokens.splice(start, 0, 'neg');
}

function backspace() {
  const { tokens } = state;
  if (state.isResult) {
    state.tokens = [];
    return;
  }
  const last = tokens.pop();
  if (isNumber(last) && last.length > 1 && !last.includes('e')) tokens.push(last.slice(0, -1));
}

function calculate() {
  const tokens = completeTokens(state.tokens);
  if (tokens.length === 0) return;

  try {
    const value = evaluate(tokens);
    const sum = formatTokens(tokens);
    state.trace = `${sum} =`;
    state.tokens = valueToTokens(value);
    state.isResult = true;
    // A number on its own isn't worth printing.
    if (tokens.some((token) => isOperator(token) || token === '%')) printEntry(sum, value);
    $('announcer').textContent = `Equals ${formatTokens(state.tokens)}`;
  } catch (error) {
    state.error = error.message;
    $('announcer').textContent = error.message;
  }
}

function press(key) {
  $('announcer').textContent = '';

  // The sum is kept after an error, so the next key carries on from it.
  state.error = '';

  if (key === '=') {
    if (!state.isResult) {
      calculate();
      render();
    }
    return;
  }

  if (key === 'clear') state.tokens = [];
  else if (key === 'back') backspace();
  else if (key === 'sign') toggleSign();
  else if (key === '(') inputOpenBracket();
  else if (key === ')') inputCloseBracket();
  else if (key === '%') inputPercent();
  else if (key === '.') inputPoint();
  else if (isOperator(key)) inputOperator(key);
  else inputDigit(key);

  state.isResult = false;
  state.trace = '';
  render();
}

/* ---------- Display ---------- */

/** The answer so far, shown while typing. Blank when there's nothing to work out. */
function previewText() {
  const tokens = completeTokens(state.tokens);
  if (!tokens.some((token) => isOperator(token) || token === '%')) return '';
  try {
    return `= ${formatTokens(valueToTokens(evaluate(tokens)))}`;
  } catch {
    return ''; // errors only show once "=" is pressed
  }
}

function render() {
  const readout = $('readout');
  const trace = $('trace');
  const sum = formatTokens(state.tokens).trimEnd() || '0';

  readout.textContent = state.error || sum;
  readout.classList.toggle('is-error', Boolean(state.error));
  readout.classList.toggle('is-result', state.isResult);
  if (state.error) trace.textContent = sum;
  else trace.textContent = state.isResult ? state.trace : previewText();

  fitReadout();
  trace.scrollLeft = trace.scrollWidth;
}

/** Shrinks long sums to fit. Beyond the smallest size, the display scrolls instead. */
function fitReadout() {
  const readout = $('readout');
  for (let size = 3.25; size >= 1.5; size -= 0.25) {
    readout.style.setProperty('--size', `${size}rem`);
    if (readout.scrollWidth <= readout.clientWidth) break;
  }
  readout.scrollLeft = readout.scrollWidth;
}

/* ---------- Paper tape ---------- */

function createEntry({ sum, value }) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'entry';
  button.title = 'Use this answer';

  const sumText = document.createElement('span');
  sumText.className = 'entry-sum';
  sumText.textContent = `${sum} =`;
  const answerText = document.createElement('span');
  answerText.className = 'entry-answer';
  answerText.textContent = formatTokens(valueToTokens(value));

  button.append(sumText, answerText);
  button.addEventListener('click', () => reuseAnswer(value));

  const item = document.createElement('li');
  item.append(button);
  return item;
}

function printEntry(sum, value) {
  tape.unshift({ sum, value });
  tape = tape.slice(0, MAX_ENTRIES);
  saveHistory();

  const item = createEntry({ sum, value });
  item.classList.add('is-new');
  $('entries').prepend(item);
  while ($('entries').children.length > MAX_ENTRIES) $('entries').lastElementChild.remove();
  $('paper').scrollTop = 0;
  updateTapeControls();
}

function updateTapeControls() {
  $('paper-empty').hidden = tape.length > 0;
  $('tear').hidden = tape.length === 0;
}

/** Adds the answer to an unfinished sum, or starts a new sum with it. */
function reuseAnswer(value) {
  const { tokens } = state;
  if (endsValue(tokens.at(-1))) tokens.length = 0;
  const answer = valueToTokens(value);
  // A minus sign already typed before a negative answer makes it positive.
  if (tokens.at(-1) === 'neg' && answer[0] === 'neg') {
    tokens.pop();
    answer.shift();
  }
  tokens.push(...answer);
  state.error = '';
  state.trace = '';
  state.isResult = false;
  render();
}

function clearTape() {
  const paper = $('paper');
  tape = [];
  saveHistory();
  $('tear').hidden = true;

  const torn = [...$('entries').children];
  const finish = () => {
    // Only remove the torn-off entries, in case a new one has just printed.
    torn.forEach((item) => item.remove());
    paper.classList.remove('is-tearing');
    updateTapeControls();
  };

  if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
    finish();
  } else {
    paper.classList.add('is-tearing');
    setTimeout(finish, 400);
  }
  $('readout').focus({ preventScroll: true });
}

/* ---------- Theme ---------- */

function labelThemeButton() {
  const isDark = document.documentElement.dataset.theme === 'dark';
  $('theme-toggle').textContent = isDark ? 'Light mode' : 'Dark mode';
}

function toggleTheme() {
  const root = document.documentElement;
  root.dataset.theme = root.dataset.theme === 'dark' ? 'light' : 'dark';
  try { localStorage.setItem('calculator-theme', root.dataset.theme); } catch { /* storage unavailable */ }
  labelThemeButton();
}

/* ---------- Mouse, touch and keyboard ---------- */

const KEYBOARD = {
  Enter: '=',
  Backspace: 'back',
  Escape: 'clear',
  Delete: 'clear',
  ',': '.',
  x: '*',
  X: '*',
};

$('keys').addEventListener('click', (event) => {
  const button = event.target.closest('[data-key]');
  if (button) press(button.dataset.key);
});

// Stops a clicked button from keeping focus. Otherwise Enter would press
// that button again instead of working out the answer.
document.addEventListener('mousedown', (event) => {
  if (event.target.closest('button')) event.preventDefault();
});

document.addEventListener('keydown', (event) => {
  if (event.ctrlKey || event.metaKey || event.altKey) return;

  // Someone using Tab to move between buttons expects Enter to press them.
  if (event.key === 'Enter' && document.activeElement.closest('button')) return;

  const key = KEYBOARD[event.key] || event.key;
  const button = [...document.querySelectorAll('[data-key]')]
    .find((item) => item.dataset.key === key);
  if (!button || key === 'sign') return;

  event.preventDefault(); // "/" opens quick find in Firefox
  if (event.repeat && key === '=') return;
  press(key);
  button.classList.add('is-pressed');
  setTimeout(() => button.classList.remove('is-pressed'), 110);
});

$('tear').addEventListener('click', clearTape);
$('theme-toggle').addEventListener('click', toggleTheme);
window.addEventListener('resize', fitReadout);

/* ---------- Start ---------- */

labelThemeButton();
$('entries').append(...tape.map(createEntry));
updateTapeControls();
render();
document.fonts?.addEventListener('loadingdone', fitReadout);
