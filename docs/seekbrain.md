# SeekBrain

## Overview

SeekBrain helps you turn a neuroscience question and a dataset into a reproducible analysis. Describe the question in chat or point to a file that contains it. Include the data location, the unit of observation, and any required methods or outputs. You can discuss an approach, request a plan, run a study, or ask for a report on existing results.

## Interaction Modes

Research is the default. You can ask for a single operation such as inspecting a table or plotting one variable. For a full study, specify the question and where the results should go.

The terminal also supports these commands.

- `/ask` supports discussion and read-only inspection.
- `/plan` creates or revises an analysis plan and stops before execution.
- `/research` returns to the default workflow.
- `/deep-research` supports additional study rounds when an unresolved question warrants further analysis.

## Research Workflow

The main agent discusses the question with you and identifies the data and requested outputs. For a full study, the Plan agent examines the inputs and designs the analysis. The Code agent implements the plan and runs it. When enabled, the Validation agent reviews the methods and results. The Report agent summarizes the available evidence and its limitations.

Keep the project directory, including its `.seekbrain/` records, to resume work. To request a new report without rerunning the analysis, select the existing project and specify the output filename and language.

## Recipes

Recipes document reusable analysis methods, assumptions, and checks. The agents consult relevant recipes while working. To request a particular method, give its name and describe how it should apply to your data. The Web UI lets you browse Analysis, Plan, and Report recipes.

## Example

Copy [03_Structural_Connectivity_Analysis](../examples/03_Structural_Connectivity_Analysis/) to a writable working directory. Open the copy in SeekBrain and send `Process query.md`. SeekBrain calls `seekbrain_study_run` to analyze the data in `source_data/` according to `query.md` and generate a report. The example asks for a consensus matrix and a dendrogram showing four modules.

To review the task first, ask SeekBrain to summarize `query.md` without running it. The file `source_data/dataset_meta.json` describes the inputs. See [data attribution](../THIRD_PARTY_NOTICES.md#03--zebrafish-structural-connectivity) for the study and license.
