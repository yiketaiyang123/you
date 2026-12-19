import assert from 'node:assert/strict';
import { cardsOf } from '../src/combat-v7.js';
const cards=cardsOf({id:'p',attr:'agi',skills:[{name:'霜暴',kind:'atk',power:100,elements:'Ⅲ风 Ⅲ水 Ⅲ水',quality:'稀有'}]});
const c=cards.find(x=>x.name==='霜暴'); assert.equal(c.resolvedEffect.effectChain[1].name,'霜暴回廊'); console.log('combat element card integration passed');
