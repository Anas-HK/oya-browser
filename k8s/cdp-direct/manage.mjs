/** Separate protected staging from ticket issuance. The legacy route remains usable during every operation. */
import { kubernetes, run } from '../warm-pool/release/api.mjs';
import { provision } from './dns.mjs';
import { change, consumers, inventory } from './route.mjs';
import { checkListener, pointsTo, published } from './probe.mjs';
import { COMMAND_TIMEOUT, DIRECT, LEGACY, NAMESPACE, WORKER } from './limits.mjs';

/** Kubernetes owns the rollout. The staged overlay cannot create or update the reserved Service. */
async function prepareListener(api, { worker, shared }) {
  const deploy = (...args) => run('kubectl', ['-n', NAMESPACE, ...args], COMMAND_TIMEOUT);
  await deploy('apply', '-f', 'k8s/cdp-direct/certificate.yaml');
  await deploy('wait', '--for=condition=Ready', 'certificate/oya-cdp-cert', '--timeout=150s');
  await deploy('apply', '-k', 'k8s/cdp-direct');
  await deploy('rollout', 'status', 'deployment/worker-direct', '--timeout=150s');
  await checkListener(worker);
  const current = await inventory(api);
  if (current.worker !== worker || current.shared !== shared) throw Error();
}

/** Validate the locked DNS plan before any Kubernetes write, then await trusted TLS before publishing. */
async function stage(api) {
  const addresses = await inventory(api);
  await pointsTo(WORKER, addresses.worker);
  await provision(addresses, () => prepareListener(api, addresses));
  await published(addresses.worker);
}

/** Recheck identity and denials immediately before issuing customer URLs. Do not trust stale staging output. */
async function verify(api) {
  if (process.env.VERIFIED_WARM_COMPARISON !== 'true') throw Error();
  const { worker } = await inventory(api);
  await consumers(api);
  await pointsTo(WORKER, worker);
  await published(worker);
}

const actions = {
  stage,
  activate: (api) => change(api, DIRECT, () => verify(api)),
  rollback: (api) => change(api, LEGACY),
};

const results = {
  stage:
    'Listener staged. Check authenticated reconnect and compare both routes on the same warm browser before activation.',
  activate: 'Direct ticket issuance selected. Wait for projection and verify fresh tickets and six warm pairs.',
  rollback:
    'Legacy ticket issuance selected. Existing sockets remain connected. Request fresh tickets after projection.',
};

/** Print fixed outcomes only. Child process errors may contain addresses or provider credentials. */
async function main(action) {
  if (!Object.hasOwn(actions, action)) throw Error();
  await actions[action](await kubernetes());
  console.log(results[action]);
}

main(process.argv[2]).catch(() => {
  console.error(
    'CDP routing could not be confirmed. Check the rollout and the current issuance setting before retrying.',
  );
  process.exitCode = 1;
});
