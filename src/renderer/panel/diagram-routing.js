(() => {
  const CLEARANCE = 10;
  const BEND_COST = 24;

  const box = ({ x, y, width, height }, padding = 0) => ({
    left: x - width / 2 - padding, right: x + width / 2 + padding,
    top: y - height / 2 - padding, bottom: y + height / 2 + padding,
  });
  const overlaps = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

  function side(from, to, vertical) {
    if (vertical && from.y !== to.y) return from.y < to.y ? 'bottom' : 'top';
    if (from.x !== to.x) return from.x < to.x ? 'right' : 'left';
    return from.y < to.y ? 'bottom' : 'top';
  }

  function endpoint(node, side, fraction) {
    const bounds = box(node), outer = box(node, CLEARANCE);
    if (side === 'left' || side === 'right') {
      const y = node.y + fraction * (node.height - 20);
      return [{ x: bounds[side], y }, { x: outer[side], y }];
    }
    const x = node.x + fraction * (node.width - 20);
    return [{ x, y: bounds[side] }, { x, y: outer[side] }];
  }

  // Spread ports on the same side in the order of the cards they connect to.
  function assignPorts(nodes, edges, vertical) {
    const groups = new Map(), ports = edges.map(() => []);
    edges.forEach(({ from, to }, i) => {
      [from, to].forEach((index, end) => {
        const node = nodes[index], other = nodes[end ? from : to];
        const face = from === to ? (end ? 'bottom' : 'right') : side(node, other, vertical);
        const key = `${index}:${face}`;
        if (!groups.has(key)) groups.set(key, []);
        const order = face === 'left' || face === 'right' ? other.y : other.x;
        groups.get(key).push({ node, face, i, end, order });
      });
    });
    for (const group of groups.values()) {
      group.sort((a, b) => a.order - b.order);
      group.forEach(({ node, face, i, end }, j) => {
        const fraction = group.length === 1 ? 0 : j / (group.length - 1) - 0.5;
        ports[i][end] = endpoint(node, face, fraction);
      });
    }
    return ports;
  }

  class MinHeap {
    items = [];

    push(entry) {
      const items = this.items;
      let i = items.length;
      while (i > 0) {
        const parent = Math.floor((i - 1) / 2);
        if (items[parent][0] <= entry[0]) break;
        items[i] = items[parent];
        i = parent;
      }
      items[i] = entry;
    }

    pop() {
      const items = this.items, first = items[0], last = items.pop();
      if (!items.length) return first;
      let i = 0;
      while (i * 2 + 1 < items.length) {
        let child = i * 2 + 1;
        if (items[child + 1]?.[0] < items[child][0]) child++;
        if (items[child][0] >= last[0]) break;
        items[i] = items[child];
        i = child;
      }
      items[i] = last;
      return first;
    }
  }

  // The grid uses card boundaries and ports as its coordinates. Every usable
  // segment lies outside the padded cards, even when a route needs a detour.
  function routeGrid(obstacles, ports, width, height) {
    const points = ports.flatMap(pair => pair.map(port => port[1]));
    const lines = values => [...new Set(values)].sort((a, b) => a - b);
    const xs = lines([6, width - 6, ...obstacles.flatMap(b => [b.left, b.right]), ...points.map(p => p.x)]);
    const ys = lines([6, height - 6, ...obstacles.flatMap(b => [b.top, b.bottom]), ...points.map(p => p.y)]);
    const columns = xs.length, size = columns * ys.length;
    const links = new Uint8Array(size);
    for (let row = 0; row < ys.length; row++) {
      for (let col = 0; col < columns; col++) {
        const x = xs[col], y = ys[row], at = row * columns + col;
        if (col + 1 < columns && !obstacles.some(b => b.top < y && y < b.bottom && b.left < xs[col + 1] && x < b.right)) links[at] |= 1;
        if (row + 1 < ys.length && !obstacles.some(b => b.left < x && x < b.right && b.top < ys[row + 1] && y < b.bottom)) links[at] |= 2;
      }
    }
    const point = i => ({ x: xs[i % columns], y: ys[Math.floor(i / columns)] });
    const index = ({ x, y }) => ys.indexOf(y) * columns + xs.indexOf(x);
    return { columns, size, links, point, index, occupied: new Uint8Array(size), directions: new Uint8Array(size) };
  }

  function shortestRoute(grid, start, end) {
    const { columns, size, links, point, index, occupied, directions } = grid;
    const origin = index(start), target = index(end);
    const cost = new Float64Array(size * 3).fill(Infinity);
    const cameFrom = new Int32Array(size * 3).fill(-1);
    const queue = new MinHeap();
    const distance = (a, b) => Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
    cost[origin * 3] = 0;
    queue.push([distance(start, end), origin * 3, 0]);
    const deltas = [-1, 1, -columns, columns];
    while (queue.items.length) {
      const [, state, currentCost] = queue.pop();
      if (currentCost !== cost[state]) continue;
      const at = Math.floor(state / 3), previousAxis = state % 3;
      if (at === target) {
        const path = [];
        for (let key = state; key !== -1; key = cameFrom[key]) path.push(key);
        path.reverse();
        for (let i = 1; i < path.length; i++) {
          const a = Math.floor(path[i - 1] / 3), b = Math.floor(path[i] / 3), axis = path[i] % 3;
          occupied[Math.min(a, b)] |= axis;
          directions[a] |= axis;
          directions[b] |= axis;
        }
        return path.map(key => point(Math.floor(key / 3)));
      }
      const here = point(at);
      for (let i = 0; i < deltas.length; i++) {
        const next = at + deltas[i], axis = i < 2 ? 1 : 2;
        if (axis === 1 && Math.floor(next / columns) !== Math.floor(at / columns)) continue;
        const link = Math.min(at, next);
        if (!(links[link] & axis)) continue;
        const there = point(next), length = distance(here, there);
        const bend = previousAxis && previousAxis !== axis ? BEND_COST : 0;
        const perpendicular = axis === 1 ? 2 : 1;
        const crossing = directions[next] & perpendicular ? 8 : 0;
        const crowding = occupied[link] & axis ? Math.min(length, 16) : crossing;
        const score = currentCost + length + bend + crowding;
        const key = next * 3 + axis;
        if (score >= cost[key]) continue;
        cost[key] = score;
        cameFrom[key] = state;
        queue.push([score + distance(there, end), key, score]);
      }
    }
    return null;
  }

  function corners(points) {
    const result = [];
    for (const point of points) {
      const last = result.at(-1), before = result.at(-2);
      if (last?.x === point.x && last.y === point.y) continue;
      if (before && ((before.x === last.x && last.x === point.x) || (before.y === last.y && last.y === point.y))) result.pop();
      result.push(point);
    }
    return result;
  }

  function labelPosition(route, { width, height, x, y }, obstacles, placed, bounds) {
    const candidates = route.slice(1).map((b, i) => {
      const a = route[i];
      return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    });
    if (Number.isFinite(x) && Number.isFinite(y)) candidates.push({ x, y });
    const span = Math.hypot(route[0].x - route.at(-1).x, route[0].y - route.at(-1).y);
    const center = route[Math.floor(route.length / 2)];
    const score = point => {
      const area = box({ ...point, width, height }, 2);
      if (area.left < 0 || area.top < 0 || area.right > bounds.width || area.bottom > bounds.height ||
          obstacles.some(node => overlaps(area, node))) return Infinity;
      return Math.hypot(point.x - center.x, point.y - center.y) +
        placed.filter(label => overlaps(area, label)).length * Math.max(100, span * 2);
    };
    const position = candidates.map(point => ({ point, cost: score(point) }))
      .filter(candidate => Number.isFinite(candidate.cost)).sort((a, b) => a.cost - b.cost)[0]?.point;
    if (position) placed.push(box({ ...position, width, height }));
    return position;
  }

  function routeEdges(nodes, edges, direction, bounds) {
    const obstacles = nodes.map(node => box(node, CLEARANCE));
    const ports = assignPorts(nodes, edges, direction === 'TB');
    const grid = routeGrid(obstacles, ports, bounds.width, bounds.height);
    const placed = [];
    return edges.map(({ position }, i) => {
      const [[from, start], [to, end]] = ports[i];
      const route = shortestRoute(grid, start, end);
      const points = route ? corners([from, ...route, to]) : position.points;
      const label = position.width ? labelPosition(points, position, obstacles, placed, bounds) : undefined;
      return { ...position, points, label };
    });
  }

  window.ArtemioDiagramRouting = { routeEdges };
})();
