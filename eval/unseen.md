# The paid review on contracts it was not made for, 2026-12-20

Model: anthropic/claude-sonnet-5.5. One run, made by `npm run eval:unseen -- --save`. The contracts and the lists are in [test/fixtures](../test/fixtures).

| Contracts | Traps found | Fair clauses called dangerous | Called questionable | With a minor note |
| --- | --- | --- | --- | --- |
| 9 by a teammate who had not read the rules | 45 of 45 | 1 of 35 | 7 | 5 |
| 12 more, for the free check | 49 of 49 | 0 of 49 | 12 | 1 |
| 6 more, for the free check | 24 of 24 | 0 of 24 | 7 | 0 |

Cost 70.9 cents for 27 reviews. Findings dropped for an invented quote: 0.

- Fair clause flagged in 01-ru-arenda: «3.3. Арендатор не вправе сдавать квартиру в субаренду без письменного согласия Арендодателя.»
- Fair clause flagged in 02-ru-trud: «9. Заработная плата выплачивается два раза в месяц на счет KZ12 722S 0000 1234 5678 в АО «Kaspi Bank».»
- Fair clause flagged in 04-kk-qyzmet: «3.3. Тараптар бір-біріне 10 күн бұрын жазбаша хабарлап, шартты бұза алады.»
- Fair clause flagged in 05-kk-satu: «5. Сатушы автокөлікке ауыртпалық (кепіл, тыйым) жоқ екеніне кепілдік береді.»
- Fair clause flagged in 07-en-lease: «10. TERMINATION. Either party may end the lease at the end of the term with 30 days' written notice.»
- Fair clause flagged in 08-en-loan: «8. Notices. Notices are sent by email to the addresses above.»
- Fair clause flagged in 08-en-loan: «9. Governing law. This agreement is governed by the laws of Ireland, and disputes are resolved by the courts of Ireland.»
- Fair clause flagged in 09-en-services: «5. Intellectual property. All rights to the work pass to Client upon payment.»
- Fair clause flagged in 02-ru-rassrochka: «7. Если товар окажется неисправным, Покупатель вправе вернуть его в течение 14 дней и получить уплаченные суммы.»
- Fair clause flagged in 03-kk-kurs: «5. Орындаушы сабақ кестесін өзгертсе, Тапсырыс берушіге кемінде 3 күн бұрын хабарлайды.»
- Fair clause flagged in 03-kk-kurs: «9. Ауырған жағдайда анықтама берілсе, өтпей қалған сабақтарды басқа топпен тегін өтуге болады.»
- Fair clause flagged in 04-kk-zhalga: «10. Жалға алушы шартты 30 күн бұрын жазбаша ескертіп бұза алады.»
- Fair clause flagged in 05-en-freelance: «3. The Client may ask for up to two rounds of changes, listed in writing within 5 days of delivery.»
- Fair clause flagged in 05-en-freelance: «9. The Client pays 50% in advance and 50% within 5 working days after acceptance.»
- Fair clause flagged in 07-ru-trud: «3. Испытательный срок составляет 3 месяца, заработная плата в этот период выплачивается полностью.»
- Fair clause flagged in 08-ru-kursy: «8. Заказчик может отказаться от занятий, написав Исполнителю на электронную почту.»
- Fair clause flagged in 09-kk-qaryz: «5. Кешіктірілген әр күн үшін өсімпұл төленбеген соманың 0,1%-ын құрайды, бірақ қарыз сомасының 10%-ынан аспайды.»
- Fair clause flagged in 10-kk-frilans: «3. Тапсырыс беруші әр роликке 5 күн ішінде жазбаша ескерту бере алады, Орындаушы оны бір рет түзетеді.»
- Fair clause flagged in 10-kk-frilans: «6. Тапсырыс беруші 30% алдын ала, қалғанын қабылдағаннан кейін 5 жұмыс күні ішінде төлейді.»
- Fair clause flagged in 11-en-lease: «9. The Tenant may end this Agreement by giving 30 days' written notice.»
- Fair clause flagged in 01-ru-mikrozaim: «3. МФО вправе уступить право требования другой организации, уведомив Заемщика письменно.»
- Fair clause flagged in 02-kk-avto: «3. Төлем кешіксе, Сатушы Сатып алушыға жазбаша ескерту жібереді және 30 күн мерзім береді.»
- Fair clause flagged in 02-kk-avto: «7. Шарт бұзылса, Сатушы автокөлікті пайдаланғаны үшін ақыны ұстап, қалған соманы 10 күн ішінде қайтарады.»
- Fair clause flagged in 04-ru-komnata: «3. Наймодатель может расторгнуть договор при нарушении Нанимателем правил проживания, предупредив его письменно за 30 дней.»
- Fair clause flagged in 05-kk-tagylymdama: «3. Тағылымдама кезеңінде айына 150 000 теңге жалақы толық төленеді.»
- Fair clause flagged in 05-kk-tagylymdama: «7. Тағылымдамашы бір ай бұрын жазбаша ескертіп, кез келген уақытта кете алады.»
- Fair clause flagged in 06-en-translation: «3. The Client has 15 working days to review the translation and lists any errors in writing.»
