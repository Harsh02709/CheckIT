import pixelmatch from 'pixelmatch'

// Use the same matcher as the runner. Decoding in a browser can involve color
// conversion, so never present a map whose count disagrees with the report.
export async function highlight({baseline,candidate,changedPixels}) {
  const images = await Promise.all([baseline,candidate].map(async url=>{
    const image = new Image()
    image.src = url
    await image.decode()
    return image
  }))
  const {naturalWidth:width,naturalHeight:height} = images[0]
  if (!width || !height || width>1600 || height>1000 ||
      width!==images[1].naturalWidth || height!==images[1].naturalHeight) {
    throw Error('Unexpected screenshot dimensions')
  }
  const canvas = document.createElement('canvas')
  canvas.width=width
  canvas.height=height
  const context = canvas.getContext('2d',{willReadFrequently:true})
  const [a,b] = images.map(image=>{
    context.clearRect(0,0,width,height)
    context.drawImage(image,0,0)
    return context.getImageData(0,0,width,height).data
  })
  const output=context.createImageData(width,height)
  const diff=pixelmatch(a,b,output.data,width,height,{
    threshold:0.1,diffMask:true,diffColor:[230,31,79]
  })
  if (diff!==changedPixels) throw Error('Pixel count differs from recorded evidence')

  // Give unchanged areas a faint grayscale background. Only counted pixels
  // receive the highlight color, including where text disappeared entirely.
  const data=output.data
  for (let i=0;i<data.length;i+=4) {
    if (data[i+3]) continue
    const gray=166+0.35*(0.2126*b[i]+0.7152*b[i+1]+0.0722*b[i+2])
    data[i]=data[i+1]=data[i+2]=gray
    data[i+3]=255
  }
  context.putImageData(output,0,0)
  return canvas.toDataURL('image/png')
}
