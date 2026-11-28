const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function setup() {
  const values = new Map();
  const sandbox = {window: {}, localStorage: {
    getItem: key => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, value),
    removeItem: key => values.delete(key)
  }, console};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'storage.js'), 'utf8'), sandbox);
  return {storage: sandbox.window.AppStorage, values};
}
const chapter = {id: '01', name: 'Example chapter', quizQuestions: [
  {title: 'Self test A', question: 'A?', answer: 'A'},
  {title: 'Self test B', question: 'B?', answer: 'B'}
], examples: [{title: 'Worked example', body: '> A worked problem\n\nIts solution.'}]};

test('each bank counts its own keys and ignores obsolete entries', () => {
  const {storage} = setup();
  const state = {mastery: {'01': {'q-0': 'right', 'e-0': 'wrong', 'a-generated': 'right', 'q-999': 'wrong'}},
    aiQuestionBank: {'01': {questions: [{id: 'generated', question: 'AI?', answer: 'AI'}]}}};
  const quiz = storage.computeMastery(state, chapter);
  assert.equal(quiz.total, 2); assert.equal(quiz.right, 1); assert.equal(quiz.wrong, 0);
  assert.equal(quiz.untouched, 1);
  assert.equal(storage.computeMastery(state, chapter, 'example').wrong, 1);
  assert.equal(storage.computeMastery(state, chapter, 'ai').right, 1);
  assert.equal(storage.computeGlobalStats(state, {'01': chapter}).progressTotal, 2);
});

test('AI identity survives bank reordering without reusing self-test records', () => {
  const {storage} = setup();
  const state = {aiQuestionBank: {'01': {questions: [{id: 'one'}, {id: 'two'}]}}};
  const first = storage.practiceItems(state, chapter, 'ai');
  state.aiQuestionBank['01'].questions.reverse();
  const second = storage.practiceItems(state, chapter, 'ai');
  assert.equal(first[0].practiceKey, second[1].practiceKey);
  assert.equal(first[0].practiceKey, 'a-one');
  assert.equal(storage.practiceItems(state, chapter)[0].practiceKey, 'q-0');
});

test('missing legacy AI IDs use content identity and retain separate progress', () => {
  const {storage} = setup();
  const state = {aiQuestionBank: {'01': {questions: [
    {title: 'First', question: 'A', answer: 'B'},
    {title: 'Second', question: 'C', answer: 'D'}
  ]}}};
  const key = storage.practiceItems(state, chapter, 'ai')[0].practiceKey;
  state.aiQuestionBank['01'].questions.reverse();
  assert.equal(storage.practiceItems(state, chapter, 'ai')[1].practiceKey, key);
  assert.notEqual(storage.practiceItems(state, chapter, 'ai')[0].practiceKey, key);
});

test('practice positions and existing q-/e- marks persist without API config', () => {
  const {storage, values} = setup();
  const state = storage.load();
  state.mastery = {'01': {'q-1': 'wrong', 'e-0': 'right'}};
  state.readingContext = {practicePositions: {'01': {quiz: {
    key: 'q-1', index: 1, order: ['q-1', 'q-0'], shuffled: true, revealed: true
  }}}};
  storage.save(state);
  const restored = storage.load();
  assert.equal(restored.readingContext.practicePositions['01'].quiz.key, 'q-1');
  assert.equal(restored.mastery['01']['q-1'], 'wrong');
  assert.equal(restored.mastery['01']['e-0'], 'right');
  assert.equal(values.has('exam-cram-review.ai-config.v1'), false);
});
