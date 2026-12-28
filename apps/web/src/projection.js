import { Vector3, OrthographicCamera } from 'three'
const camera = new OrthographicCamera(-1,1,1,-1,0.1,2000)
const vertices = [[-27,0,-27],[27,0,-27],[27,0,27],[-27,0,27],[-27,-12,27],[27,-12,27],[27,-12,-27]]
const faces = [[0,1,2,3],[3,2,5,4],[2,1,6,5]]
export function project(offset) {
  const radians=Math.PI/4+offset*.7
  camera.position.set(100*Math.sin(radians),66,100*Math.cos(radians))
  camera.lookAt(0,0,0)
  camera.updateMatrixWorld()
  const projected = vertices.map(v=>{
    const point=new Vector3(...v).project(camera)
    return point.x.toFixed(2)+','+(-point.y).toFixed(2)
  })
  return faces.map(face=>face.map(index=>projected[index]).join(' '))
}
