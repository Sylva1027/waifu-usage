import { pipeline } from "./pipeline.mjs";
import { model } from "./props.mjs";
export const studio = (canvas) => pipeline(canvas, model);
