/**
 * SARIF 2.1.0 formatter for GitHub Code Scanning and enterprise security tabs.
 */

import { TOOL_NAME, TOOL_VERSION } from "../core/constants.js";
import type { RuleDefinition, ScanReport } from "../core/types.js";

/** Converts a ScanReport and rule catalog into a valid SARIF 2.1.0 JSON string. */
export function formatSarifReport(
  report: ScanReport,
  rules: readonly RuleDefinition[],
): string {
  const sarif = {
    $schema: "https://json.schemastore.org/sarif-2.1.0.json",
    version: "2.1.0",
    runs: [
      {
        tool: {
          driver: {
            name: TOOL_NAME,
            version: TOOL_VERSION,
            informationUri: "https://github.com/PatelDeepB/ironexit",
            rules: rules.map((rule) => ({
              id: rule.id,
              name: rule.title,
              shortDescription: { text: rule.title },
              fullDescription: { text: rule.summary },
              defaultConfiguration: {
                level: rule.defaultSeverity === "BLOCK" ? "error" : "warning",
              },
            })),
          },
        },
        results: report.findings.map((finding) => ({
          ruleId: finding.ruleId,
          level: finding.severity === "BLOCK" ? "error" : "warning",
          message: {
            text: `${finding.title}. ${finding.evidence} Remediation: ${finding.remediation}`,
          },
          locations: [
            {
              physicalLocation: {
                artifactLocation: { uri: finding.filePath },
                ...(finding.lineNumber !== undefined
                  ? { region: { startLine: finding.lineNumber } }
                  : {}),
              },
            },
          ],
        })),
      },
    ],
  };
  return JSON.stringify(sarif, null, 2);
}
