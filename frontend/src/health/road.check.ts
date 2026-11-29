// Runnable check for the road helpers:  node src/health/road.check.ts
import assert from 'node:assert/strict'
import { clock, currentStop, hm, since, slept } from './road.ts'

assert.equal(clock('00:30'), '12:30 AM')
assert.equal(clock('13:05'), '1:05 PM')
assert.equal(clock('12:00'), '12:00 PM')
assert.equal(hm(370), '6h 10m')
assert.equal(hm(45), '45m')
assert.equal(hm(120), '2h')
assert.equal(slept('23:30', '07:00'), 450) // across midnight
assert.equal(slept('01:00', '08:00'), 420)
assert.equal(since('01:00', '08:00'), 1020) // 1 AM is late in a day that starts at 8 AM

// the stop you're at: last one whose time has come, counted from wake, across midnight
const times = ['08:00', '09:00', '13:30', '20:45', '00:30', '01:00']
assert.equal(currentStop(times, '08:00'), 0)
assert.equal(currentStop(times, '12:59'), 1)
assert.equal(currentStop(times, '13:30'), 2)
assert.equal(currentStop(times, '23:59'), 3)
assert.equal(currentStop(times, '00:45'), 4) // past midnight, still today's route
assert.equal(currentStop(times, '07:00'), 5) // before waking: asleep
assert.equal(currentStop([], '10:00'), -1)

console.log('road.check: ok')
