# SeekBrain prompts

`<seekbrain_context>` identifies the current mode and project.
`assistant.md` supplies `<research_request>` for all modes.
`research.md` supplies `<seekbrain_workflow>` for Research and Deep Research.
The runtime adds round decisions only in Deep Research. Ask and Plan each
receive guidance limited to their own scope.

These are added as SeekBrain sections in Pi's structured system prompt. Pi retains
its declared-tool guidance, working directory, project instructions and skills.
The CLI sends ordinary user messages; there is no `/entry` template or mandatory
workflow wrapper. Stage prompts remain local to their scientific responsibilities.
