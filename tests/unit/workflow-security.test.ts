import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';

const repoRoot = path.resolve(__dirname, '..', '..');

function readWorkflow(name: string) {
  return fs.readFileSync(path.join(repoRoot, '.github', 'workflows', name), 'utf8');
}

function workflowFiles() {
  const workflowDir = path.join(repoRoot, '.github', 'workflows');
  return fs.readdirSync(workflowDir)
    .filter((name) => name.endsWith('.yml') || name.endsWith('.yaml'))
    .map((name) => ({ name, content: readWorkflow(name) }));
}

describe('workflow security posture', () => {

  it('keeps the software rehearsal manual, reviewed and separate from paid sales', () => {
    const text = readWorkflow('software-recovery-rehearsal.yml');
    const workflow = JSON.parse(execFileSync('ruby', ['-ryaml', '-rjson', '-e',
      'puts JSON.generate(YAML.load_file(ARGV.fetch(0)))', path.join(repoRoot, '.github/workflows/software-recovery-rehearsal.yml')
    ], { encoding: 'utf8' }));
    expect(workflow.permissions).toEqual({ contents: 'read' });
    expect(workflow.jobs.rehearse.environment).toBe('production-recovery');
    expect(workflow.jobs.rehearse.if).toBe("github.ref == 'refs/heads/main'");
    expect(workflow.concurrency['cancel-in-progress']).toBe(false);
    expect(text).not.toMatch(/\n  (push|schedule|pull_request):|STRIPE_SECRET|RESEND_API_KEY|--target=production|--preview-only/);
    const steps = workflow.jobs.rehearse.steps;
    expect(steps[0].run).toContain('^[a-f0-9]{40}$');
    expect(steps.find((step: any) => step.with?.repository)?.with.repository).toBe('aindaco1/dust-wave-licensing');
    expect(steps.find((step: any) => step.with?.repository)?.with['ssh-key']).toBe('${{ secrets.LICENSING_SOURCE_READ_KEY }}');
    expect(steps.find((step: any) => step.with?.repository)?.with['persist-credentials']).toBe(false);
    expect(steps.at(-1).with.path).toBe('${{ runner.temp }}/software-recovery.json');
  });

  it('captures every four hours without admitting restore or payment authority', () => {
    const text = readWorkflow('capture-production-backup.yml');
    const workflow = JSON.parse(execFileSync('ruby', ['-ryaml', '-rjson', '-e',
      'puts JSON.generate(YAML.load_file(ARGV.fetch(0)))', path.join(repoRoot, '.github/workflows/capture-production-backup.yml')
    ], { encoding: 'utf8' }));
    expect(text).toContain("cron: '17 */4 * * *'");
    expect(workflow.permissions).toEqual({ contents: 'read' });
    expect(workflow.jobs.capture.environment).toBe('production-backup');
    expect(workflow.jobs.capture.if).toContain("github.ref == 'refs/heads/main'");
    expect(workflow.jobs.capture.if).toContain("vars.BACKUP_SCHEDULE_ENABLED == 'true'");
    expect(workflow.concurrency.group).toBe('production-backup');
    expect(workflow.concurrency['cancel-in-progress']).toBe(false);
    const steps = workflow.jobs.capture.steps;
    expect(steps[0].with['fetch-depth']).toBe(0);
    expect(steps[0].with['persist-credentials']).toBe(false);
    expect(steps[1].with.ref).toMatch(/^[a-f0-9]{40}$/);
    const capture = steps.find((step: any) => step.env?.RECOVERY_ARCHIVE_URI);
    expect(capture.run).toContain('capture-recovery-archive.py');
    expect(capture.run).toContain('scripts/store-backup.mjs --remote --kv-values --skip-build');
    expect(capture.env.RECOVERY_REQUIRE_R2).toBe('true');
    expect(capture.env.RECOVERY_IDENTITY_VARIABLE).toBe('STORE_BACKUP_AGE_IDENTITY');
    expect(steps.at(-1).with.path).toBe('${{ runner.temp }}/backup-verification.json');
    expect(text).not.toMatch(/--admin-exports|ADMIN_SECRET|STRIPE_SECRET_KEY|--execute|s3 rm|--delete|restore\.mjs/);
  });

  it('provisions only GitHub-sealed backup credentials behind the existing recovery approval gate', () => {
    const text = readWorkflow('provision-backup-credentials.yml');
    const workflow = JSON.parse(execFileSync('ruby', ['-ryaml', '-rjson', '-e',
      'puts JSON.generate(YAML.load_file(ARGV.fetch(0)))', path.join(repoRoot, '.github/workflows/provision-backup-credentials.yml')
    ], { encoding: 'utf8' }));
    expect(text).not.toMatch(/\n  (push|schedule|pull_request):/);
    expect(workflow.permissions).toEqual({ contents: 'read' });
    expect(workflow.jobs.seal.environment).toBe('production-recovery');
    expect(workflow.jobs.seal.if).toBe("github.ref == 'refs/heads/main'");
    const steps = workflow.jobs.seal.steps;
    expect(steps[0].with.ref).toMatch(/^[a-f0-9]{40}$/);
    expect(steps.find((step: any) => step.env?.BACKUP_ENV_PUBLIC_KEY).run)
      .toBe('/usr/bin/python3 scripts/seal-backup-credentials.py');
    expect(steps.at(-1).with.path).toBe('${{ runner.temp }}/sealed-backup-credentials.json');
    expect(steps.at(-1).with['retention-days']).toBe(1);
    expect(text).not.toMatch(/CLOUDFLARE_API_TOKEN|ADMIN_SECRET|STRIPE_SECRET_KEY|STRIPE_RECOVERY_READ_KEY|GH_TOKEN|contents: write/);
  });

  it('keeps archive verification manual, protected, and limited to sanitized evidence', () => {
    const text = readWorkflow('verify-recovery-archive.yml');
    const workflow = JSON.parse(execFileSync('ruby', ['-ryaml', '-rjson', '-e',
      'puts JSON.generate(YAML.load_file(ARGV.fetch(0)))', path.join(repoRoot, '.github/workflows/verify-recovery-archive.yml')
    ], { encoding: 'utf8' }));
    expect(text).toContain('workflow_dispatch:');
    expect(text).not.toMatch(/\n  (push|schedule|pull_request):/);
    expect(workflow.permissions).toEqual({ contents: 'read' });
    expect(workflow.jobs.verify.environment).toBe('production-recovery');
    const steps = workflow.jobs.verify.steps;
    expect(steps[0].with.ref).toMatch(/^[a-f0-9]{40}$/);
    expect(steps.find((step: any) => step.env?.RECOVERY_ARCHIVE_URI).run)
      .toBe('python3 scripts/verify-recovery-archive.py');
    expect(steps.at(-1).with.path).toBe('${{ runner.temp }}/recovery-archive-verification.json');
    expect(text).not.toMatch(/RECOVERY_DRILL_ENABLED|ADMIN_SECRET|STRIPE_SECRET_KEY|restore --/);
  });

  it('keeps immutable action and npm dependency updates automated', () => {
    const dependabot = fs.readFileSync(path.join(repoRoot, '.github', 'dependabot.yml'), 'utf8');

    expect(dependabot).toContain('package-ecosystem: github-actions');
    expect(dependabot).toContain('package-ecosystem: npm');
    expect(dependabot).toContain('directory: /worker');
  });

  it('pins every external action to an immutable commit and declares token permissions', () => {
    for (const { name, content } of workflowFiles()) {
      expect(content, `${name} must declare least-privilege token permissions`).toMatch(/^permissions:\n/m);
      for (const line of content.split(/\r?\n/)) {
        const action = line.match(/^\s*uses:\s*([^\s#]+)/)?.[1] || '';
        if (!action || action.startsWith('./')) continue;
        const ref = action.split('@').pop() || '';
        expect(ref, `${name} has a mutable action reference: ${action}`).toMatch(/^[0-9a-f]{40}$/);
      }
    }
  });

  it('pins cache purging to the Cloudflare API instead of an unpinned third-party action', () => {
    const deploy = readWorkflow('deploy.yml');

    expect(deploy).not.toContain('jakejarvis/cloudflare-purge-action@master');
    expect(deploy).toContain('https://api.cloudflare.com/client/v4/zones/${CLOUDFLARE_ZONE}/purge_cache');
    expect(deploy).toContain('CLOUDFLARE_CACHE_PURGE_TOKEN');
    expect(deploy).toContain('/admin/workers-cache/purge');
    expect(deploy).toContain('WORKERS_CACHE_PURGE_SECRET');
    expect(deploy).toContain('for attempt in 1 2 3 4 5 6');
    expect(deploy).toContain('waiting for Worker propagation');
    expect(deploy).toContain('sleep "$((attempt * 5))"');
    expect(deploy).toContain('npm run cloudflare:admin-response-rule -- --verify-public --require-current');
    expect(deploy).toContain('npm run test:crawl-endpoints -- --base=https://shop.dustwave.xyz');
    expect(deploy).not.toContain('CLOUDFLARE_CACHE_RULES_API_TOKEN');
    expect(deploy).not.toContain('CLOUDFLARE_EMAIL:');
    expect(deploy).not.toContain('CLOUDFLARE_KEY:');
  });

  it('keeps production deploy manual-only so release merges do not deploy', () => {
    const deploy = readWorkflow('deploy.yml');
    const workflowHeader = deploy.split('\njobs:')[0];
    const deployJob = deploy.split('  deploy:')[1];

    expect(deploy).toContain('workflow_dispatch:');
    expect(deploy).not.toMatch(/\n\s+push:\s*\n/);
    expect(deploy).not.toContain("github.event_name == 'push'");
    expect(deploy).toContain("description: 'Reviewed release branch, tag, or commit'");
    expect(deploy).toContain("default: 'main'");
    expect(deploy.match(/ref: \$\{\{ inputs\.ref \}\}/g)).toHaveLength(1);
    expect(deploy.match(/ref: \$\{\{ needs\.prepare-media\.outputs\.ref \|\| inputs\.ref \}\}/g)).toHaveLength(1);
    expect(deploy).toContain("github.ref == 'refs/heads/main'");
    expect(deploy).toContain('git merge-base --is-ancestor HEAD origin/main');
    expect(deploy).toContain('commit: ${{ steps.source.outputs.commit }}');
    expect(deployJob).toContain('ref: ${{ needs.build.outputs.commit }}');
    expect(readWorkflow('merge-smoke.yml')).toContain('wrangler deploy --dry-run --env=""');
    expect(deploy).toContain("needs.prepare-media.result == 'success' || needs.prepare-media.result == 'skipped'");
    expect(deploy).toContain("needs.build.result == 'success'");
    expect(deploy).toContain('node ./scripts/optimize-media.mjs --write --publish');
    expect(deploy).toContain('node ./scripts/optimize-media.mjs --publish-check');
    expect(deploy).toContain('npx wrangler deploy -c wrangler.toml --env=""');
    // The shared action-pin check enforces immutable refs; keep deployment placement here.
    expect(deployJob).toMatch(/^\s+uses: actions\/deploy-pages@[0-9a-f]{40}(?:\s|$)/m);
    expect(deploy).toContain('group: "production-operations"');
    expect(workflowHeader).toContain('permissions:\n  contents: read');
    expect(workflowHeader).not.toContain('pages: write');
    expect(workflowHeader).not.toContain('id-token: write');
    expect(deployJob).toContain('permissions:\n      contents: read\n      pages: write\n      id-token: write');
  });

  it('sends media optimization changes through a pull request', () => {
    const workflow = readWorkflow('media-optimization.yml');

    expect(workflow).toContain('pull-requests: write');
    expect(workflow).toContain('gh pr create');
    expect(workflow).toContain('bot/media-optimization-${GITHUB_RUN_ID}');
    expect(workflow).not.toMatch(/git push\s+origin\s+main/);
    expect(workflow).not.toMatch(/git push\s+origin\s+HEAD:main/);
  });

  it('keeps scheduled Podman E2E read-only and local', () => {
    const workflow = readWorkflow('podman-e2e.yml');

    expect(workflow).toContain('schedule:');
    expect(workflow).toContain("cron: '17 9 * * 1'");
    expect(workflow).toContain('permissions:\n  contents: read');
    expect(workflow).toContain('npm run podman:doctor');
    expect(workflow).toContain('npm run test:e2e:headless:podman');
    expect(workflow).toContain('SKIP_STRIPE: "true"');
    expect(workflow).not.toContain('contents: write');
    expect(workflow).not.toContain('pull-requests: write');
    expect(workflow).not.toMatch(/git push|gh pr create|wrangler deploy|deploy:worker|npm run deploy/);
    expect(workflow).not.toMatch(/CLOUDFLARE_API_TOKEN|CLOUDFLARE_ACCOUNT_ID|STRIPE_LIVE_SECRET_KEY/);
  });

  it('keeps release provider evidence read-only and provider-scoped', () => {
    const workflow = readWorkflow('release-provider-evidence.yml');

    expect(workflow).toContain('permissions:\n  contents: read');
    expect(workflow).toContain('CLOUDFLARE_DNS_API_TOKEN');
    expect(workflow).toContain('CLOUDFLARE_ZONE_ID');
    expect(workflow).toContain('npm run release:providers -- --cloudflare-dns-only --strict --no-dev-vars');
    expect(workflow).toContain('npm run cloudflare:admin-response-rule -- --verify-public --require-current');
    expect(workflow).not.toContain('CLOUDFLARE_CACHE_RULES_API_TOKEN');
    expect(workflow).not.toContain('--apply');
    expect(workflow).not.toMatch(/wrangler deploy|deploy:worker|purge_cache|contents: write|pull-requests: write/);
  });

  it('collects scheduled Workers Cache evidence without purge or configuration mutations', () => {
    const workflow = readWorkflow('workers-cache-evidence.yml');

    expect(workflow).toContain("cron: '17 3 * * *'");
    expect(workflow).toContain("timezone: 'America/Denver'");
    expect(workflow).toContain('environment: production-observability');
    expect(workflow).toContain('group: production-operations');
    expect(workflow).toContain('CLOUDFLARE_ANALYTICS_API_TOKEN');
    expect(workflow).toContain('WORKERS_CACHE_EVIDENCE_SECRET');
    expect(workflow).toContain('WORKERS_CACHE_EVIDENCE_ROUTE');
    expect(workflow).toContain('--route="${WORKERS_CACHE_EVIDENCE_ROUTE}"');
    expect(workflow).toContain('npm run cache:observability');
    expect(workflow).toContain('permissions:\n  contents: read');
    expect(workflow).not.toMatch(/workers-cache\/purge|wrangler deploy|deploy:worker|contents: write|pull-requests: write/);
  });

  it('runs weekly recovery readiness with synthetic data and read-only provider evidence', () => {
    const workflow = readWorkflow('recovery-readiness.yml');

    expect(workflow).toContain("cron: '43 3 * * 0'");
    expect(workflow).toContain("timezone: 'America/Denver'");
    expect(workflow).toContain('npm run restore:rehearse');
    expect(workflow).toContain('npm run backup:readiness');
    expect(workflow).toContain('--cloudflare-dns-only --strict --no-dev-vars');
    expect(workflow).toContain('SKIP_STRIPE: "true"');
    const providerStep = workflow.split('- name: Run read-only Cloudflare provider evidence')[1]
      .split('- name: Run representative Podman restore rehearsal')[0];
    expect(providerStep).toContain('SITE_BASE: https://shop.dustwave.xyz');
    expect(providerStep).toContain('WORKER_BASE: https://checkout.dustwave.xyz');
    const jobEnvironment = workflow.split('    steps:')[0];
    expect(jobEnvironment).toContain('SITE_BASE: http://127.0.0.1:4002');
    expect(jobEnvironment).toContain('WORKER_BASE: http://127.0.0.1:8989');
    expect(workflow).not.toMatch(/backup:snapshot|--kv-values|--r2-objects|wrangler deploy|contents: write|pull-requests: write/);
  });

  it('checks scheduled production posture against synchronized production origins', () => {
    const workflow = readWorkflow('production-posture.yml');
    const syncIndex = workflow.indexOf('npm run sync:worker-config');
    const providersIndex = workflow.indexOf('npm run release:providers');
    const postureIndex = workflow.indexOf('npm run production:posture');

    expect(workflow).toContain("cron: '11 4 * * 1'");
    expect(workflow).toContain("timezone: 'America/Denver'");
    expect(syncIndex).toBeGreaterThan(0);
    expect(providersIndex).toBeGreaterThan(syncIndex);
    expect(postureIndex).toBeGreaterThan(providersIndex);
    expect(workflow).toContain('id: providers');
    expect(workflow).toContain('npm run release:providers -- --no-dev-vars --json-output=provider-evidence.json');
    expect(workflow).not.toContain('npm run release:providers -- --strict --no-dev-vars --json-output=provider-evidence.json');
    expect(workflow).toContain("if: steps.providers.outcome == 'failure' || steps.posture.outcome == 'failure'");
    expect(workflow).not.toMatch(/wrangler deploy|deploy:worker|purge_cache|contents: write|pull-requests: write/);
  });

  it('pins the localization review runtime and keeps the workflow read-only', () => {
    const workflow = readWorkflow('localization-review.yml');

    expect(workflow).toContain("ruby-version: '3.2'");
    expect(workflow).toContain('npm run test:i18n');
    expect(workflow).toContain('npm run release:i18n-seo-evidence');
    expect(workflow).toContain('npm run localization:review');
    expect(workflow).toContain('permissions:\n  contents: read');
    expect(workflow).not.toMatch(/contents: write|pull-requests: write|wrangler deploy|deploy:worker/);
  });

  it('keeps quarterly captured-data recovery approval-gated and preview-only', () => {
    const workflow = readWorkflow('recovery-operations.yml');
    const drill = fs.readFileSync(path.join(repoRoot, 'scripts', 'protected-recovery-drill.sh'), 'utf8');

    expect(workflow).toContain("cron: '17 4 1 1,4,7,10 *'");
    expect(workflow).toContain("timezone: 'America/Denver'");
    expect(workflow).toContain("vars.RECOVERY_DRILL_ENABLED == 'true'");
    expect(workflow).toContain('environment: production-recovery');
    expect(workflow).toContain('group: production-operations');
    expect(workflow).toContain('STORE_BACKUP_AGE_IDENTITY');
    expect(workflow).toContain('STORE_BACKUP_ADMIN_LOGIN_TOKEN');
    expect(workflow).toContain('STORE_RECOVERY_ARCHIVE_ACCOUNT_ID');
    expect(workflow).toContain('STORE_RECOVERY_ARCHIVE_S3_URI');
    expect(workflow).toContain('STORE_RECOVERY_ARCHIVE_AWS_ACCESS_KEY_ID');
    expect(workflow).toContain('STORE_RECOVERY_ARCHIVE_AWS_SECRET_ACCESS_KEY');
    expect(workflow).toContain('npm run recovery:traffic-preflight');
    expect(workflow).toContain('CLOUDFLARE_WORKER_SCRIPT_NAME');
    expect(workflow).toContain('protected-recovery-drill.sh');
    const protectedJob = workflow.split('  protected-preview-restore:')[1];
    const protectedJobHeader = protectedJob.split('    steps:')[0];
    expect(protectedJobHeader).not.toContain('${{ runner.temp }}');
    expect(workflow).toContain('STORE_RECOVERY_TRAFFIC_EVIDENCE: ${{ runner.temp }}/recovery-preflight/recovery-traffic-preflight.json');
    expect(drill).toContain('--target=preview');
    expect(drill).toContain('--preview-r2-bucket=');
    expect(drill).toContain('--acknowledge-sensitive=STORE_SENSITIVE_BACKUP');
    expect(drill).toContain('--stripe-mode=required');
    expect(drill).toContain('--expected-stripe-mode=live');
    expect(drill).toContain('--verify');
    expect(drill).toContain('restoreReadbackVerified');
    expect(drill).toContain('--cleanup-preview');
    expect(drill).toContain('STORE_PREVIEW_RESTORE_CLEANUP');
    expect(drill).toContain('previewCleanupVerified');
    expect(drill).toContain('STRIPE_SECRET_KEY');
    expect(workflow).toContain('STRIPE_RECOVERY_READ_KEY');
    expect(workflow).toContain('sudo apt-get install -y age');
    expect(workflow).toContain('aws --version');
    expect(workflow).not.toContain('sudo apt-get install -y age awscli');
    expect(drill).toContain('RESTORE_RESULT="${WORK_DIR}/restore-result.json"');
    expect(workflow).toContain('STORE_RECOVERY_ARCHIVE_ACCESS_KEY_ID');
    expect(workflow).toContain('STORE_RECOVERY_ARCHIVE_S3_ENDPOINT');
    expect(workflow).toContain("STORE_RECOVERY_ARCHIVE_LOCK_DAYS: ${{ vars.STORE_RECOVERY_ARCHIVE_LOCK_DAYS || '400' }}");
    expect(workflow).toContain("STORE_RECOVERY_ARCHIVE_PROVIDER: ${{ vars.STORE_RECOVERY_ARCHIVE_PROVIDER || 'cloudflare-r2' }}");
    expect(drill).toContain('The recovery archive account must be separate from production.');
    expect(drill).toContain('STORE_RECOVERY_ARCHIVE_S3_URI must include a bounded Store-only prefix.');
    expect(drill).toContain('archive-lock-probe');
    expect(drill).toContain('s3 rm "$lock_probe_uri"');
    expect(drill).toContain('archiveLockDeleteRejected: true');
    expect(drill).toContain('aws "${archive_cli_args[@]}" s3 cp');
    expect(drill).toContain('--endpoint-url "$ARCHIVE_ENDPOINT"');
    expect(drill).toContain('cmp -s');
    expect(drill).toContain('offAccountArchiveVerified');
    expect(drill).not.toContain('${EVIDENCE_DIR}/restore-result.json');
    expect(drill).not.toContain('--target=production');
    expect(drill).not.toContain('STORE_PRODUCTION_RESTORE');
    expect(workflow).not.toMatch(/contents: write|pull-requests: write|wrangler deploy|deploy:worker/);
  });
});
