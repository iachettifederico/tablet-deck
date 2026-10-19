import { test } from 'node:test';
import assert from 'node:assert/strict';
import { swipeDirection, adjacentTabId } from '../public/swipes.mjs';

const tabs = [{ id: 'main' }, { id: 'audio' }, { id: 'lights' }];

test('left swipes advance and right swipes go back without wrapping', () => {
  assert.equal(swipeDirection({ x: 180, y: 100 }, { x: 100, y: 104 }), 1);
  assert.equal(swipeDirection({ x: 100, y: 100 }, { x: 180, y: 104 }), -1);
  assert.equal(adjacentTabId(tabs, 'main', 1), 'audio');
  assert.equal(adjacentTabId(tabs, 'audio', -1), 'main');
  assert.equal(adjacentTabId(tabs, 'lights', 1), 'lights');
  assert.equal(adjacentTabId(tabs, 'main', -1), 'main');
});

test('short and vertical gestures do not navigate tabs', () => {
  assert.equal(swipeDirection({ x: 100, y: 100 }, { x: 145, y: 102 }), 0);
  assert.equal(swipeDirection({ x: 100, y: 100 }, { x: 170, y: 220 }), 0);
  assert.equal(swipeDirection({ x: 100, y: 100 }, { x: 40, y: 170 }), 0);
});
