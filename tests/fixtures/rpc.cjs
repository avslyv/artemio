const { setTimeout: delay } = require('node:timers/promises');
const requests = require('node:readline').createInterface({ input: process.stdin });

async function serve() {
  for await (const line of requests) {
    const { method, id, params, result } = JSON.parse(line);
    switch (method) {
      case 'review':
        console.log(JSON.stringify({ id: -id, method: 'fileReview', params }));
        break;
      case undefined:
        console.log(JSON.stringify({ id: -id, result }));
        break;
      case 'hang': continue;
      case 'exit': process.exit(7); break;
      case 'fail':
        console.log(JSON.stringify({ id, error: { message: 'Deliberate failure' } }));
        break;
      default: {
        console.log(JSON.stringify({ method: 'progress', params: { text: 'hello' } }));
        const frame = JSON.stringify({ id, result: params });
        process.stdout.write(frame.substring(0, 7));
        await delay(10);
        console.log(frame.substring(7));
      }
    }
  }
}

void serve();
