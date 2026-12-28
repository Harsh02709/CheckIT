// Profiles are opt-in and local to this exact browser origin. Preserve only
// validation inputs. Files, Git coordinates and run evidence are transient.
const key = 'checkit.projects.v1'

export function loadProjects() {
  const stored = JSON.parse(localStorage.getItem(key) || '[]')
  if (!Array.isArray(stored) || !stored.every(item =>
    typeof item?.project === 'string' && ['web', 'api'].includes(item.kind)
    && ['github','zip','regression','control'].includes(item.scenario)
    && item.manifest?.version===1 && item.manifest.kind===item.kind)) {
    throw Error('Invalid project storage. Check local browser settings.')
  }
  return stored
}

export function removeProject(project) {
  const projects = loadProjects().filter(p=>p.project!==project)
  localStorage.setItem(key, JSON.stringify(projects))
  return projects
}

export function profileFor({ project, scenario, kind, manifest }) {
  if (!project.trim()) throw Error('Choose a project name first.')
  if (manifest.kind!==kind || manifest.version!==1) throw Error('Expected a version 1 manifest for this project type.')
  const profile = {project, scenario, kind, manifest}
  const raw = JSON.stringify(profile)
  // Reject common sensitive fields, URLs with query strings, and browser form values.
  // This cannot detect every credential, so never save automatically.
  if (/(authorization|secret|password|access[_-]?key|api[_-]?key|token|cookie|private key|bearer |"fill":|\?)/i.test(raw)) {
    throw Error('Cannot save plans containing sensitive fields, form inputs or query strings.')
  }
  if (new TextEncoder().encode(raw).length > 32768) throw Error('Project exceeds 32 KiB.')
  return profile
}

export function saveProject(input) {
  const profile = profileFor(input)
  const projects = [profile,...loadProjects().filter(p=>p.project!==profile.project)]
  if (projects.length>30) throw Error('Remove a saved project first. The limit is 30.')
  localStorage.setItem(key,JSON.stringify(projects))
  return projects
}
