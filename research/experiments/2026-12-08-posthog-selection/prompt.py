"""Token protocol shared between training and scoring for causal yes/no rankers."""
def prompt_tokens(tokenizer,protocol):
    if protocol=="coder":
        start=('<|im_start|>system\nYou predict frontend CI regressions. Answer yes or no.<|im_end|>\n'
               '<|im_start|>user\nCould this change make the following Jest test fail?\nChange:\n')
        middle='\nJest test:\n'
        end='<|im_end|>\n<|im_start|>assistant\n'
    else:
        start=('<|im_start|>system\nJudge whether the Document meets the requirements based on the Query and the Instruct provided. '
               'Note that the answer can only be "yes" or "no".<|im_end|>\n<|im_start|>user\n<Instruct>: Given a pull request diff, '
               'rank a test file higher if the change could cause that test to fail.\n<Query>: ')
        middle='\n<Document>: '
        end='<|im_end|>\n<|im_start|>assistant\n<think>\n\n</think>\n\n'
    return tuple(tokenizer.encode(text,add_special_tokens=False) for text in (start,middle,end))
