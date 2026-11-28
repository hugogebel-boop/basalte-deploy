// Branche, commit et run du déploiement, montrés dans la console et repris par « Redéployer ».

import { execFileSync } from "node:child_process"

/** @param {string} cwd @param {string[]} args */
const git = (cwd, args) => {
  try {
    return execFileSync("git", args, { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim() || undefined
  } catch {
    return undefined
  }
}

/**
 * La branche donnée (`--branch`, `BASALTE_BRANCH`) prime : sous `repository_dispatch`, `GITHUB_REF_NAME` est la
 * branche par défaut du dépôt, pas celle qui est construite. Sinon d'après GitHub Actions, puis d'après Git.
 * @param {NodeJS.ProcessEnv} env
 * @param {string} root
 */
export function metaOf(env, root) {
  const runUrl =
    env.GITHUB_SERVER_URL === "https://github.com" && env.GITHUB_REPOSITORY && env.GITHUB_RUN_ID
      ? `${env.GITHUB_SERVER_URL}/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_ID}`
      : undefined
  const branch =
    env.BASALTE_BRANCH || env.GITHUB_HEAD_REF || env.GITHUB_REF_NAME || git(root, ["rev-parse", "--abbrev-ref", "HEAD"])
  const commitSha = git(root, ["rev-parse", "HEAD"]) ?? env.GITHUB_SHA
  const commitMessage = git(root, ["log", "-1", "--pretty=%B"])?.slice(0, 2000)
  return {
    ...(branch && branch !== "HEAD" ? { branch: branch.slice(0, 255) } : {}),
    ...(commitSha ? { commitSha } : {}),
    ...(commitMessage ? { commitMessage } : {}),
    ...(runUrl ? { runUrl } : {}),
  }
}
