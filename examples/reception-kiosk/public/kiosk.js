// The kiosk has no <input>: the name and the date of birth are plain text that
// on-screen buttons edit. A physical key press does nothing.
const mainSymptoms = [
  'Headache', 'Dizziness', 'Fever', 'Fatigue', 'Insomnia', 'Cough', 'Shortness of breath',
  'Sore throat', 'Ear pain', 'Chest pain', 'Palpitations', 'Abdominal pain', 'Nausea',
  'Diarrhea', 'Back pain', 'Joint pain', 'Injury', 'Skin rash', 'Itchy eyes', 'Toothache',
];
const otherSymptoms = [
  'Headache', 'Dizziness', 'Fever', 'Fatigue', 'Chills', 'Cough', 'Runny nose',
  'Sore throat', 'Ear pain', 'Chest tightness', 'Palpitations', 'Abdominal pain', 'Nausea',
  'Vomiting', 'Diarrhea', 'Constipation', 'Muscle ache', 'Swelling', 'Skin rash', 'Blurred vision',
];
const durations = [
  'Less than a day', 'One to two days', 'Three days', 'About a week', 'A few weeks', 'More than a month',
];
const allergiesAndMedication = [
  'None', 'Penicillin', 'Sulfa drugs', 'Aspirin', 'Latex', 'Pollen', 'Food allergy',
  'Blood thinners', 'Blood pressure medication', 'Diabetes medication', 'Painkillers', 'Other',
];
const letterRows = ['qwertyuiop', 'asdfghjkl', 'zxcvbnm'];
const digitRows = ['123', '456', '789', '0'];

const state = {
  step: 'welcome',
  name: '',
  digits: '',
  mainSymptom: '',
  otherSymptoms: [],
  duration: '',
  allergies: [],
  error: '',
};

const screen = document.getElementById('screen');

function el(tag, attributes = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attributes)) {
    if (key === 'onclick') node.addEventListener('click', value);
    else if (value === true) node.setAttribute(key, '');
    else if (value !== false) node.setAttribute(key, value);
  }
  node.append(...children);
  return node;
}

const button = (label, onclick, attributes = {}) => el('button', { type: 'button', onclick, ...attributes }, label);

const dateOfBirth = () => {
  const { digits } = state;
  return [digits.slice(0, 4), digits.slice(4, 6), digits.slice(6, 8)].filter(Boolean).join('-');
};

function change(edit) {
  edit();
  render();
}

// The first letter of each word is a capital, so the keyboard needs no shift key.
function typeLetter(letter) {
  const atWordStart = state.name === '' || state.name.endsWith(' ');
  state.name += atWordStart ? letter.toUpperCase() : letter;
}

function toggle(field, value) {
  const chosen = state[field];
  state[field] = chosen.includes(value) ? chosen.filter((item) => item !== value) : [...chosen, value];
  // "None" excludes every other allergy or medication, and any other choice drops "None".
  if (field === 'allergies') {
    state.allergies = value === 'None' ? state.allergies.filter((item) => item === 'None') : state.allergies.filter((item) => item !== 'None');
  }
}

function choices(legend, options, field, multiple) {
  const group = el('fieldset', { class: 'choices' }, el('legend', {}, legend));
  for (const option of options) {
    const input = el('input', {
      type: multiple ? 'checkbox' : 'radio',
      name: field,
      checked: multiple ? state[field].includes(option) : state[field] === option,
      onclick: () => change(() => (multiple ? toggle(field, option) : (state[field] = option))),
    });
    group.append(el('label', { class: 'choice' }, input, el('span', {}, option)));
  }
  return group;
}

function keys(rows, onKey) {
  const pad = el('div', { class: 'keys' });
  for (const row of rows) {
    pad.append(el('div', { class: 'key-row' }, ...[...row].map((key) => button(key, () => change(() => onKey(key)), { class: 'key' }))));
  }
  return pad;
}

function nav({ back, next, nextLabel = 'Next', nextEnabled = true, onNext = () => go(next) }) {
  return el(
    'div',
    { class: 'nav' },
    back ? button('Back', () => go(back), { class: 'secondary' }) : '',
    button(nextLabel, onNext, { class: 'primary', disabled: !nextEnabled }),
  );
}

function go(step) {
  state.step = step;
  state.error = '';
  render();
}

const screens = {
  welcome: () => [
    el('h1', {}, 'Welcome'),
    el('p', {}, 'Touch the button to check in for your visit.'),
    button('Check in', () => go('name'), { class: 'primary big' }),
  ],
  name: () => [
    el('h1', {}, 'What is your name?'),
    el('div', { class: 'display', role: 'status', 'aria-label': 'Name' }, state.name || ' '),
    keys(letterRows, typeLetter),
    el(
      'div',
      { class: 'key-row' },
      button('Space', () => change(() => { if (state.name !== '' && !state.name.endsWith(' ')) state.name += ' '; }), { class: 'key wide' }),
      button('Backspace', () => change(() => { state.name = state.name.slice(0, -1); }), { class: 'key wide' }),
    ),
    nav({ back: 'welcome', next: 'birth', nextEnabled: state.name.trim() !== '' }),
  ],
  birth: () => [
    el('h1', {}, 'What is your date of birth?'),
    el('p', {}, 'Enter eight digits: year, month, day.'),
    el('div', { class: 'display', role: 'status', 'aria-label': 'Date of birth' }, dateOfBirth() || ' '),
    keys(digitRows, (digit) => { if (state.digits.length < 8) state.digits += digit; }),
    el('div', { class: 'key-row' }, button('Backspace', () => change(() => { state.digits = state.digits.slice(0, -1); }), { class: 'key wide' })),
    nav({ back: 'name', next: 'main', nextEnabled: state.digits.length === 8 }),
  ],
  main: () => [
    el('h1', {}, 'What is your main symptom?'),
    choices('Main symptom', mainSymptoms, 'mainSymptom', false),
    nav({ back: 'birth', next: 'other', nextEnabled: state.mainSymptom !== '' }),
  ],
  other: () => [
    el('h1', {}, 'Do you have other symptoms?'),
    choices('Other symptoms', otherSymptoms, 'otherSymptoms', true),
    nav({ back: 'main', next: 'duration' }),
  ],
  duration: () => [
    el('h1', {}, 'How long have you had the main symptom?'),
    choices('Duration', durations, 'duration', false),
    nav({ back: 'other', next: 'allergies', nextEnabled: state.duration !== '' }),
  ],
  allergies: () => [
    el('h1', {}, 'Allergies and current medication'),
    choices('Allergies and medication', allergiesAndMedication, 'allergies', true),
    nav({ back: 'duration', next: 'confirm', nextEnabled: state.allergies.length > 0 }),
  ],
  confirm: () => [
    el('h1', {}, 'Please confirm'),
    el(
      'dl',
      {},
      ...[
        ['Name', state.name],
        ['Date of birth', dateOfBirth()],
        ['Main symptom', state.mainSymptom],
        ['Other symptoms', state.otherSymptoms.join(', ') || 'None'],
        ['Duration', state.duration],
        ['Allergies and medication', state.allergies.join(', ')],
      ].flatMap(([term, detail]) => [el('dt', {}, term), el('dd', {}, detail)]),
    ),
    state.error ? el('p', { class: 'error', role: 'alert' }, state.error) : '',
    nav({ back: 'allergies', nextLabel: 'Confirm', onNext: confirm }),
  ],
};

async function confirm() {
  const response = await fetch('/api/receptions', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      name: state.name,
      dateOfBirth: dateOfBirth(),
      mainSymptom: state.mainSymptom,
      otherSymptoms: state.otherSymptoms,
      duration: state.duration,
      allergies: state.allergies,
    }),
  });
  if (response.status === 201) {
    location.href = `/ticket/${(await response.json()).number}`;
    return;
  }
  state.error = response.status === 409 ? 'This patient is already checked in.' : 'Check-in failed. Please ask the front desk.';
  render();
}

function render() {
  screen.replaceChildren(...screens[state.step]());
}

render();
