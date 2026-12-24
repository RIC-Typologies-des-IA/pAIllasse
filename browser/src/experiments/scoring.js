import { scoreTextWithInference } from "../inference/scoring.js";

/**
 * Prepare score data for recordExperimentRun(). Keep raw scores separate from
 * provenance so compareExperimentRuns can compare values without parsing metadata.
 */
export async function scoreExperimentOutput(args) {
  const evaluation = await scoreTextWithInference(args);
  return {
    scores: evaluation.scores,
    scoring: {
      profileId: evaluation.profileId,
      inferenceProfileId: evaluation.inferenceProfileId,
      taskId: evaluation.taskId,
      provenance: evaluation.provenance,
      createdAt: evaluation.createdAt
    }
  };
}
