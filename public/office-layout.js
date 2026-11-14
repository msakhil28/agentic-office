// Shared by the renderer and layout tests. Dimensions are in scene metres.
export function createFloorPlan(agents) {
  const preferred = ['Engineering', 'Product', 'QA', 'Marketing', 'Release', 'Sales', 'Other', 'Legal'];
  const teams = [...new Set(agents.map(agent => agent.team))];
  teams.sort((a, b) => {
    const rank = team => preferred.includes(team) ? preferred.indexOf(team) : preferred.length;
    return rank(a) - rank(b) || a.localeCompare(b);
  });
  const rooms = [];
  let z = 8;
  for (let index = 0; index < teams.length; index += 2) {
    const pair = teams.slice(index, index + 2);
    const depth = Math.max(6.8, ...pair.map(team => Math.ceil(agents.filter(agent => agent.team === team).length / 3) * 2.8 + 2));
    pair.forEach((team, side) => {
      const x = side === 0 ? 0 : 21;
      const members = agents.filter(agent => agent.team === team);
      const door = { x: side === 0 ? 9 : 21, z: z + depth - 1.05 };
      const corridorX = side === 0 ? 10.5 : 19.5;
      const seats = members.map((agent, seat) => {
        const sx = x + 1.65 + (seat % 3) * 2.8;
        const sz = z + 1.7 + Math.floor(seat / 3) * 2.8;
        return { agent, x: sx, z: sz, exit: [[sx + 1.08, sz - .62], [sx + 1.08, door.z], [door.x, door.z], [corridorX, door.z]] };
      });
      rooms.push({ team, x, z, width: 9, depth, side, door, corridorX, seats });
    });
    z += depth;
  }
  const departmentEnd = Math.max(35.2, z);
  const amenities = [
    { id: 'cafeteria', name: 'Cafeteria', x: 34, z: 0, width: 18, depth: 11, floor: 0, doorZ: 9.4 },
    { id: 'games', name: 'Game room', x: 34, z: 12, width: 18, depth: 11, floor: 0, doorZ: 21.4 },
    { id: 'library', name: 'Library & focus', x: 34, z: 24, width: 10, depth: 10, floor: 0, doorZ: 32.4 },
    { id: 'wellness', name: 'Wellness room', x: 45, z: 24, width: 7, depth: 10, floor: 0, doorZ: 32.4 },
  ];
  return { width: 52, depth: departmentEnd + 5, rooms, teams, amenities, northCrossing: 7, southCrossing: departmentEnd + .9, departmentEnd };
}

// Cross the central garden only at the open north or south passage.
export function corridorRoute(plan, from, to) {
  if (from[0] === to[0]) return [to];
  const crossing = [plan.northCrossing, plan.southCrossing].sort((a, b) =>
    Math.abs(from[1] - a) + Math.abs(to[1] - a) - Math.abs(from[1] - b) - Math.abs(to[1] - b)
  )[0];
  return [[from[0], crossing], [to[0], crossing], to];
}
