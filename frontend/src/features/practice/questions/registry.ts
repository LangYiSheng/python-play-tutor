import type { Component } from 'vue';
import type { QuestionKind } from '../../../../../shared/questions';
import CodeCompareAnswer from './CodeCompareAnswer.vue';
import CodeOrderAnswer from './CodeOrderAnswer.vue';
import ChoiceAnswer from './ChoiceAnswer.vue';
import MultipleChoiceAnswer from './MultipleChoiceAnswer.vue';
import FillAnswer from './FillAnswer.vue';
import InteractiveAnswer from './InteractiveAnswer.vue';
import ProgrammingQuestion from '../ProgrammingQuestion.vue';
import ProgrammingPaperSummary from '../ProgrammingPaperSummary.vue';

interface QuestionView { input: Component; standalone?: boolean; paper?: Component }
export const questionViews: Record<QuestionKind, QuestionView> = {
  single_choice: { input: ChoiceAnswer },
  multiple_choice: { input: MultipleChoiceAnswer },
  boolean: { input: ChoiceAnswer },
  fill: { input: FillAnswer },
  code_order: { input: CodeOrderAnswer },
  code_compare: { input: CodeCompareAnswer },
  interactive: { input: InteractiveAnswer },
  python: { input: ProgrammingQuestion, standalone: true, paper: ProgrammingPaperSummary },
};
