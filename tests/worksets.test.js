import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  userFunction,
  buildWorksetList,
  WORKSET_PROPERTY_NAMES,
} from '../src/public/worksets.js';

/**
 * Minimal stand-in for the Viewer's worker-side property database.
 * attributes: [{ name, displayName }] (index = attrId)
 * objects: { [dbId]: [[attrId, value], ...] }
 */
const fakePdb = (attributes, objects) => {
  const values = [];
  const props = {};
  for (const [dbId, pairs] of Object.entries(objects)) {
    props[dbId] = pairs.map(([attrId, value]) => {
      values.push(value);
      return [attrId, values.length - 1];
    });
  }
  return {
    enumAttributes: (cb) => attributes.forEach((def, attrId) => cb(attrId, def)),
    enumObjects: (cb) => Object.keys(props).forEach((dbId) => cb(Number(dbId))),
    enumObjectProperties: (dbId, cb) => {
      for (const [attrId, valueId] of props[dbId]) {
        if (cb(attrId, valueId)) break;
      }
    },
    getAttrValue: (_attrId, valueId) => values[valueId],
  };
};

describe('worksets userFunction', () => {
  it('groups objects by the Workset property', () => {
    const pdb = fakePdb(
      [{ name: 'Category' }, { name: 'Workset', displayName: 'Workset' }],
      {
        1: [[0, 'Walls'], [1, 'Shell']],
        2: [[1, 'Interior']],
        3: [[1, 'Shell']],
        4: [[0, 'Doors']],
      },
    );
    assert.deepEqual(userFunction(pdb, WORKSET_PROPERTY_NAMES), {
      Shell: [1, 3],
      Interior: [2],
    });
  });

  it('matches the Russian display name', () => {
    const pdb = fakePdb([{ name: 'ELEM_PARTITION_PARAM', displayName: 'Рабочий набор' }], {
      7: [[0, 'Общие уровни и сетки']],
    });
    assert.deepEqual(userFunction(pdb, WORKSET_PROPERTY_NAMES), {
      'Общие уровни и сетки': [7],
    });
  });

  it('returns null when the model has no workset property', () => {
    const pdb = fakePdb([{ name: 'Category' }], { 1: [[0, 'Walls']] });
    assert.equal(userFunction(pdb, WORKSET_PROPERTY_NAMES), null);
  });

  it('counts an object once when both names are present', () => {
    const pdb = fakePdb(
      [{ name: 'Workset' }, { name: 'x', displayName: 'Рабочий набор' }],
      { 1: [[0, 'A'], [1, 'A']] },
    );
    assert.deepEqual(userFunction(pdb, WORKSET_PROPERTY_NAMES), { A: [1] });
  });

  it('stays self-contained so the Viewer can run it in its worker', () => {
    // The Viewer serialises the function; it must rebuild from its source.
    const rebuilt = new Function(`${userFunction.toString()}; return userFunction;`)();
    const pdb = fakePdb([{ name: 'Workset' }], { 5: [[0, 'Shell']] });
    assert.deepEqual(rebuilt(pdb, WORKSET_PROPERTY_NAMES), { Shell: [5] });
  });
});

describe('buildWorksetList', () => {
  it('keeps only elements, drops empty worksets and sorts by name', () => {
    const groups = {
      'Workset 10': [1, 2],
      'Workset 2': [3, 99],
      'Family : Doors': [100],
    };
    const isElement = (dbId) => dbId < 50;
    assert.deepEqual(buildWorksetList(groups, isElement), [
      { name: 'Workset 2', dbIds: [3] },
      { name: 'Workset 10', dbIds: [1, 2] },
    ]);
  });

  it('returns an empty list for models without worksets', () => {
    assert.deepEqual(buildWorksetList(null, () => true), []);
  });
});
