import schema from '../../../schemas/checkit.schema.json' with { type: 'json' }

// Mirror the website form constraints without compiling schemas in the browser.
// The runner still validates every submitted plan before starting the journey.
const {journey, viewports, performance, timeoutMs, maxChangedPercent} = schema.properties
const {steps} = journey.properties
const selector = new RegExp(steps.items.properties.selector.pattern)
const path = new RegExp(schema.definitions.path.pattern)
export const maxSteps = steps.maxItems
export const maxViews = viewports.maxItems
export const sizes = viewports.items.properties

function only(object, allowed) {
  return object && typeof object === 'object' && !Array.isArray(object) &&
    Object.keys(object).every(key=>Object.hasOwn(allowed,key))
}
function bounded(value, rule) {
  return Number.isFinite(value) && (rule.type !== 'integer' || Number.isInteger(value)) &&
    value >= rule.minimum && value <= rule.maximum
}

export function actionOf(step) {
  const actions = ['click','text','fill'].filter(action=>Object.hasOwn(step,action))
  return actions.length===1 ? actions[0] : null
}

export function changeAction(step, action) {
  return {selector:step.selector, [action]:action==='click' ? true : ''}
}

export function nextSize(views) {
  const presets = [{width:1280,height:800},{width:390,height:844},{width:768,height:900}]
  return presets.find(size=>!views.some(v=>v.width===size.width && v.height===size.height))
}

export function inspectWebsite(plan,imported=false) {
  const raw = message=>({raw:true, message})
  if ('build' in plan && plan.build!==schema.properties.build.const) return raw('The only supported website build is typescript.')
  const items = plan.journey?.steps
  const views = plan.viewports
  const perf = plan.performance
  // Keep structures the form cannot represent in the JSON editor. Never drop
  // unknown fields or guess which action an ambiguous step should perform.
  if (plan.kind!=='web' || plan.version!==1 || !only(plan,schema.properties) ||
      Object.keys(schema.else.properties).some(key=>Object.hasOwn(plan,key)) ||
      !only(plan.journey,journey.properties) || !only(perf,performance.properties)) {
    return raw('Use a version 1 website plan with journey and performance settings.')
  }
  if (!Array.isArray(items) || items.length>maxSteps || !Array.isArray(views) || views.length>maxViews) {
    return raw(`Include up to ${maxSteps} journey steps and ${maxViews} viewports in the JSON plan.`)
  }
  if (views.some(view=>!only(view,sizes))) return raw('Each viewport needs a width and height in pixels.')
  for (const [i,step] of items.entries()) {
    if (!only(step,steps.items.properties) || !actionOf(step) || ('click' in step && step.click!==true)) {
      return raw(`Step ${i+1} needs a selector and exactly one action. Choose click, text or fill.`)
    }
  }
  if (plan.build && !imported) return {field:'build',message:'Turn off the TypeScript build or select ZIP archives or GitHub refs.'}
  if (!items.length) return {field:'name', message:'Add at least one step to the journey.'}
  if (!views.length) return {field:'name', message:'Add at least one viewport.'}
  const name = plan.journey.name
  if (typeof name!=='string' || !name || [...name].length>schema.definitions.name.maxLength) {
    return {field:'name',message:'Use a journey name of 1 to 80 characters.'}
  }
  for (const [field,value] of [['Starting',plan.journey.path],['Readiness',plan.readyPath],['Request',perf.path]]) {
    if (typeof value!=='string' || !path.test(value)) {
      return {field, message:field+' path must start with a single slash and stay within the application.'}
    }
  }
  for (const [i,step] of items.entries()) {
    if (typeof step.selector!=='string' || !selector.test(step.selector)) {
      return {field:'selector'+i,message:`Step ${i+1} needs a simple selector such as h1, .title or #reserve.`}
    }
    const action=actionOf(step)
    const value=step[action]
    if (action!=='click' && (typeof value!=='string' || [...value].length>steps.items.properties[action].maxLength ||
        (action==='text' && !value))) {
      return {field:'value'+i,message:`Step ${i+1} needs ${action==='text'?'expected text':'a form value'} of up to 200 characters.`}
    }
  }
  if (!items.some(step=>step.text)) return {field:'action0',message:'Include a Check text step to verify the journey.'}
  for (const [i,view] of views.entries()) {
    for (const dimension of ['width','height']) {
      const rule=sizes[dimension]
      if (!bounded(view[dimension],rule)) {
        return {field:dimension+i,message:`Viewport ${i+1} ${dimension} must be a whole number from ${rule.minimum} to ${rule.maximum}.`}
      }
    }
    if (views.slice(0,i).some(v=>v.width===view.width && v.height===view.height)) {
      return {field:'width'+i,message:`Viewport ${i+1} repeats an earlier size. Choose a different width or height.`}
    }
  }
  if (!bounded(plan.maxChangedPercent,maxChangedPercent)) {
    return {field:'tolerance',message:'Visual change tolerance must be between 0 and 100%.'}
  }
  if (plan.timeoutMs!==undefined && !bounded(plan.timeoutMs,timeoutMs)) {
    return {message:'Timeout must be between 100 and 3000 ms.'}
  }
  for (const [key,rule] of Object.entries(performance.properties)) {
    if (key==='path' || (key==='maxErrorPercent' && !(key in perf))) continue
    if (!bounded(perf[key],rule)) return {message:`Performance ${key} must be between ${rule.minimum} and ${rule.maximum}.`}
  }
  if (perf.count>perf.rps*6) return {field:'Request',message:'Reduce the request count or increase the rate to fit six seconds.'}
  return null
}
