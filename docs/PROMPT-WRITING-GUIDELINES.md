# Prompt Writing Guidelines

## Purpose

Use these guidelines when writing or reviewing prompts for AI assistants and coding agents that work on IT-Notifier.

The goal is to make instructions clear, testable, and safe to execute. Use the ASD-STE100 Simplified Technical English standard as a writing reference. Aim to follow approximately 80% of its principles.

This is a practical writing guideline. It is not a claim of formal ASD-STE100 compliance or certification.

## Core rules

1. **Use short sentences.** Put one main instruction in each sentence.
2. **Use common words.** Prefer familiar terms over complex or vague wording.
3. **Use direct instructions.** State what the agent must do.
4. **Use consistent terms.** Use one name for each project, component, file, and operation.
5. **Define technical terms.** Explain terms that may have more than one meaning.
6. **State conditions explicitly.** Describe when an instruction applies and when it does not apply.
7. **Separate facts from assumptions.** Mark assumptions and unknown information.
8. **Define the expected result.** State which files, behaviours, or outputs must change.
9. **Define validation.** State how to check the result, such as build, tests, lint, or manual checks.
10. **Avoid unnecessary wording.** Remove repeated, decorative, or unrelated instructions.

## Technical accuracy

Simplification must not change technical meaning.

- Keep API names, class names, identifiers, commands, parameters, paths, and error messages exact.
- Do not translate code identifiers or command syntax.
- Keep required domain terms when a simpler word would be inaccurate.
- Include versions, operating systems, paths, and environment details when they affect the task.
- Do not replace a precise requirement with a vague expression such as "make it better" or "handle it correctly".

## Safe change instructions

Prompts for this repository must define the change boundary.

- Identify the repository, branch, and relevant project when known.
- List the files or areas that the agent may change.
- State which files or behaviours must remain unchanged.
- Do not remove existing features unless the user explicitly requests this change.
- Do not overwrite local work or discard uncommitted changes.
- Do not merge or close a pull request without explicit approval.
- Keep unrelated changes out of the task.
- If a required detail is missing, ask one focused question or state a safe assumption.

## Recommended prompt structure

Use this order when it fits the task:

1. **Context:** Describe the project and the current state.
2. **Goal:** State the required result.
3. **Scope:** List what may change.
4. **Restrictions:** List what must not change.
5. **Requirements:** Give clear, numbered instructions.
6. **Validation:** Define the checks that must pass.
7. **Delivery:** State the expected summary, files, commits, or pull request status.

## Prompt template

```text
Context:
[Describe the project, current branch, and relevant technical details.]

Goal:
[Describe the required result in one or two sentences.]

Scope:
- [List the files or components that may change.]

Restrictions:
- Do not change [protected files or behaviours].
- Do not remove existing features.
- Do not merge or close pull requests.
- Do not discard local changes.

Requirements:
1. [First action.]
2. [Second action.]
3. [Third action.]

Validation:
- Run [build or type check].
- Run [relevant tests].
- Report any check that could not run.

Delivery:
- List the files changed.
- Summarise the implementation.
- Report test results and known limitations.
- State the branch and pull request status.
```

## Interpretation rules

When an agent receives a prompt:

- Follow explicit requirements before making optional improvements.
- Do not treat an example as a requirement unless the prompt says so.
- Do not infer permission to change unrelated files or systems.
- Do not report a command, test, deployment, or change as successful unless its result confirms success.
- If the repository state differs from the prompt, inspect it before taking action.
- If instructions conflict, stop and explain the conflict before making a risky change.

## Language

Prompts may be written in Brazilian Portuguese or British English. Keep the same principles in both languages:

- Use direct, simple sentences.
- Keep technical names unchanged.
- Use numbered steps for procedures.
- Use bullet lists for independent requirements.
- Avoid idioms, slang, and ambiguous references such as "that", "there", or "the previous one" when the target is not clear.

## Practical acceptance checklist

Before using a prompt, check that:

- [ ] The goal is clear.
- [ ] The scope is defined.
- [ ] Protected behaviour and files are identified.
- [ ] Technical names and commands are exact.
- [ ] Requirements are specific and testable.
- [ ] Validation steps are defined.
- [ ] The prompt does not grant unintended permission.
- [ ] The expected delivery is clear.

## Reference

ASD-STE100 is the source standard for Simplified Technical English. These guidelines apply selected principles as a practical aid for prompt writing. They do not replace the official standard or its controlled vocabulary and grammar rules.
