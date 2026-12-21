import http from 'k6/http';
import { sleep } from 'k6';
import { Rate } from 'k6/metrics';

const valid = new Rate('valid_routes');
export const options = {
  stages: [{duration:'10s', target:6}, {duration:'20s', target:6}, {duration:'10s', target:1}],
  thresholds: {valid_routes:['rate==1'], http_req_duration:['p(95)<250']},
  maxRedirects: 0,
};

export default function () {
  const r = http.get('http://127.0.0.1:8080/live', {timeout:'2s'});
  let slot = 'error';
  if (r.status === 200) {
    try {
      const body = r.json();
      if ((body.slot === 'blue' && body.version === '1.0.0') ||
          (body.slot === 'green' && body.version === '1.1.0')) slot = body.slot;
    } catch { /* Invalid responses count as failures. */ }
  }
  valid.add(slot !== 'error');
  console.log('LAB ' + JSON.stringify([Date.now(), __VU, slot, r.timings.duration]));
  sleep(0.2);
}
