import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

// Load the same browser-native module used by the Three.js scene.
const { createFloorPlan, corridorRoute } = createRequire(import.meta.url)('../public/office-layout.js');
const teams = ['Engineering', 'QA', 'Product', 'Marketing', 'Sales', 'Release', 'Legal', 'Other'];

test('department rooms have separate interiors and a doorway onto the circulation loop', () => {
  const agents = teams.map((team, i) => ({ id: String(i), team }));
  const plan = createFloorPlan(agents);
  assert.equal(plan.rooms.length, teams.length);
  const assigned = new Set();
  for (const room of plan.rooms) {
    assert.ok(room.x === 0 || room.x === 21);
    assert.ok(room.z >= 8 && room.z + room.depth <= plan.departmentEnd);
    assert.ok(room.door.z > room.z + .8 && room.door.z < room.z + room.depth - .8);
    for (const other of plan.rooms) {
      if (other === room) continue;
      const overlaps = room.x < other.x + other.width && room.x + room.width > other.x && room.z < other.z + other.depth && room.z + room.depth > other.z;
      assert.equal(overlaps, false);
    }
    for (const seat of room.seats) {
      assert.ok(!assigned.has(seat.agent.id)); assigned.add(seat.agent.id);
      assert.ok(seat.x > room.x + 1 && seat.x < room.x + room.width - 1);
      assert.ok(seat.z > room.z + 1 && seat.z < room.door.z);
      assert.deepEqual(seat.exit.at(-2), [room.door.x, room.door.z]);
      assert.deepEqual(seat.exit.at(-1), [room.corridorX, room.door.z]);
    }
  }
  assert.equal(assigned.size, agents.length);
});

test('rooms grow for additional hires and preserve every seat, including custom departments', () => {
  const agents = Array.from({ length: 19 }, (_, i) => ({ id: String(i), team: i < 13 ? 'Engineering' : 'Research' }));
  const plan = createFloorPlan(agents);
  let seats = 0;
  for (const room of plan.rooms) {
    const locations = new Set();
    for (const seat of room.seats) {
      const key = `${seat.x}/${seat.z}`;
      assert.ok(!locations.has(key)); locations.add(key);
      assert.ok(seat.z + .5 < room.door.z);
      assert.ok(seat.exit[0][0] < room.x + room.width);
      seats++;
    }
  }
  assert.equal(seats, agents.length);
  assert.ok(plan.depth >= 32.2);
  const empty = createFloorPlan([]);
  assert.equal(empty.rooms.length, 0);
  assert.ok(empty.depth >= 32.2);
});

test('cross-wing routes go around the garden and same-wing routes stay in their corridor', () => {
  const plan = createFloorPlan(teams.map(team => ({ team })));
  assert.deepEqual(corridorRoute(plan, [10.5, 12], [10.5, 22]), [[10.5, 22]]);
  for (const [from, to] of [[[10.5, 12], [19.5, 14]], [[19.5, 24], [10.5, 26]]]) {
    let previous = from;
    for (const point of corridorRoute(plan, from, to)) {
      assert.ok(previous[0] === point[0] || previous[1] === point[1]);
      if (previous[0] !== point[0]) assert.ok(point[1] === plan.northCrossing || point[1] === plan.southCrossing);
      previous = point;
    }
    assert.deepEqual(previous, to);
  }
});

test('expanded amenities occupy one floor, fit the slab and stay clear of departments', () => {
  const plan = createFloorPlan(teams.map(team => ({ team })));
  assert.ok(plan.width * plan.depth > 2 * 30 * 32.2);
  assert.deepEqual(plan.amenities.map((room: { id: string }) => room.id), ['cafeteria', 'games', 'library', 'wellness']);
  for (const room of plan.amenities) {
    assert.equal(room.floor, 0);
    assert.ok(room.x >= 34 && room.x + room.width <= plan.width);
    assert.ok(room.z >= 0 && room.z + room.depth <= plan.departmentEnd);
    for (const other of [...plan.rooms, ...plan.amenities]) {
      if (other === room) continue;
      const overlaps = room.x < other.x + other.width && room.x + room.width > other.x && room.z < other.z + other.depth && room.z + room.depth > other.z;
      assert.equal(overlaps, false);
    }
  }
  const path = corridorRoute(plan, [19.5, 18], [32, 21.4]);
  assert.ok(path[0][1] === plan.northCrossing || path[0][1] === plan.southCrossing);
  assert.deepEqual(path.at(-1), [32, 21.4]);
});
