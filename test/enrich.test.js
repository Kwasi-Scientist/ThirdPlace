import test from 'node:test';
import assert from 'node:assert/strict';
import {same} from '../src/enrich.js';
const base={name:'Starbucks Coffee',region:'westchester',lat:41,lon:-73.8,attributes:{address:'50 Main Street'}};
test('brand variations merge but distinct branches remain separate',()=>{
  assert.ok(same(base,{...base,name:'Starbucks',lat:41.0001}));
  assert.ok(!same(base,{...base,lat:41.0006,attributes:{address:'90 Main St'}}));
  assert.ok(!same(base,{...base,lat:41.0025}));
  assert.ok(!same(base,{...base,name:'Other Coffee'}));
});
