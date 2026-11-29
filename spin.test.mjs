import test from 'node:test';
import assert from 'node:assert/strict';
import {SPIN_PRIZES,spinIndex} from './tables.mjs';

test('the spin wheel keeps a house margin and gives 3x most of the time',()=>{
 const counts=SPIN_PRIZES.map(()=>0);
 for(let roll=0;roll<1000;roll++)counts[spinIndex(roll)]++;
 // every roll lands on the prize as often as its stated chance
 assert.deepEqual(counts,SPIN_PRIZES.map(([,chance])=>chance));
 assert.equal(SPIN_PRIZES[0][0],3);assert.equal(counts[0],800);
 // four entries in, 3.5 entries out on average
 const average=SPIN_PRIZES.reduce((sum,[times,chance])=>sum+times*chance,0)/1000;
 assert.equal(average,3.5);
});
