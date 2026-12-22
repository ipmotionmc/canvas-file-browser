const gone = () => { throw new Error("此版本不含本机 AI 模型") }
export const pipeline = gone, env = { allowLocalModels: false, backends: { onnx: { wasm: {} } } }, RawImage = { read: gone, fromBlob: gone }
const model = { from_pretrained: gone }
export { model as AutoProcessor, model as AutoModelForImageTextToText, model as AutoModelForVision2Seq, model as Gemma4ForConditionalGeneration, model as CLIPTextModelWithProjection, model as CLIPVisionModelWithProjection, model as AutoTokenizer, model as MusicgenForConditionalGeneration, model as KokoroTTS, model as TextStreamer }
export default {}
