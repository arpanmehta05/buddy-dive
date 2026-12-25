const { WhisperGateway } = require("./vercel");

// NVIDIA's free trial. Without an effort, its models think for a long time.
class Nvidia extends WhisperGateway {
  static stream = true;
  static label = "NVIDIA";
  static busyWaits = [1000, 3000, 6000];
  static endpoint = "https://integrate.api.nvidia.com/v1/chat/completions";
  options() {
    return { reasoning_effort: "low" };
  }
}
module.exports = { Nvidia };
